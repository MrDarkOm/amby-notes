//! Forward-only recovery. Before each no-replace move or checked rewrite, the
//! journal names the exact pre- and post-state. The cursor advances separately.

use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use unicode_normalization::UnicodeNormalization;
use walkdir::WalkDir;

use crate::{atomic_fs, durable, history};

#[path = "journal_error.rs"]
mod error;
pub(super) use error::JournalError;

use super::rewrite_rule::RewriteRule;

const RELATIVE: &str = ".amby/recovery/cli/structural.json";
const CURSOR: &str = ".amby/recovery/cli/cursor";
const MAX_BYTES: u64 = 64 * 1024 * 1024;
#[path = "move_identity.rs"]
mod move_identity;
pub(super) use move_identity::identity_of;
use move_identity::{
    manifest_id_from_text, unique_manifest_id, unique_note_id, verify_completed_moves,
    verify_move_path,
};

const STAGING_PREFIX: &str = ".amby-tmp-cli-";

#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub(super) enum MoveIdentity {
    /// A single Markdown note carrying a trusted `amby-id`.
    Note { id: String },
    /// A database manifest JSON carrying a non-empty string `id`.
    Manifest { id: String },
    /// Markdown notes and database manifests inside a moved directory, keyed by path relative
    /// to the moved root (`/`-separated).
    Directory {
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        notes: Vec<(String, String)>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        manifests: Vec<(String, String)>,
        #[serde(default)]
        has_unidentified_notes: bool,
    },
}

#[derive(Deserialize, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub(super) enum Step {
    Move {
        from: String,
        to: String,
        digest: String,
        /// Identity evidence captured before the move. Older journals omit this field and fall
        /// back to a matching rewrite step's `before` header or exact `digest`.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        identity: Option<MoveIdentity>,
    },
    Rewrite {
        path: String,
        before: String,
        after: String,
        snapshot: String,
        /// Makes the same change in a text saved since the plan. Journals of older versions have
        /// none.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        rule: Option<RewriteRule>,
    },
    ArchiveRecord {
        path: String,
        before: Option<String>,
        after: Option<String>,
    },
    WorkspaceMetadata {
        path: String,
        before: Vec<u8>,
        after: Vec<u8>,
    },
    History {
        changes: Vec<(String, String)>,
    },
}

#[derive(Deserialize, Serialize)]
struct Journal {
    version: u32,
    steps: Vec<Step>,
}

fn path(root: &Path) -> Result<PathBuf, JournalError> {
    Ok(durable::guarded_path(
        root,
        RELATIVE,
        "structural recovery",
    )?)
}

pub(super) fn present(root: &Path) -> Result<bool, JournalError> {
    present_path(&path(root)?)
}

pub(super) fn mentions(root: &Path, relative: &str) -> bool {
    let plain = RELATIVE
        .split('/')
        .fold(root.to_path_buf(), |acc, part| acc.join(part));
    if matches!(fs::symlink_metadata(&plain), Err(error) if error.kind() == std::io::ErrorKind::NotFound)
    {
        return false;
    }
    let Ok(path) = path(root) else {
        return true;
    };
    match read_text(&path) {
        Ok(None) => false,
        Ok(Some(text)) => text.contains(relative),
        Err(_) => true,
    }
}

fn present_path(path: &Path) -> Result<bool, JournalError> {
    match fs::symlink_metadata(path) {
        Ok(_) => Ok(true),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(error) => Err(error.into()),
    }
}

fn packed(journal: &Journal) -> Result<Vec<u8>, JournalError> {
    let bytes = serde_json::to_vec(journal)?;
    if bytes.len() as u64 > MAX_BYTES {
        return Err(JournalError::TooLarge);
    }
    Ok(bytes)
}

pub(super) fn start(root: &Path, steps: Vec<Step>) -> Result<(), &'static str> {
    let version = if steps
        .iter()
        .any(|step| matches!(step, Step::WorkspaceMetadata { .. }))
    {
        2
    } else {
        1
    };
    let journal = Journal { version, steps };
    let destination = path(root).map_err(|_| "accessDenied")?;
    validate(&journal).map_err(|_| "invalidArguments")?;
    let bytes = packed(&journal).map_err(|_| "operationTooLarge")?;
    let cursor = cursor_path(root).map_err(|_| "accessDenied")?;
    if present_path(&destination).map_err(|_| "unavailable")? {
        return Err("recoveryRequired");
    }
    // An unreferenced cursor may remain if the journal was removed just
    // before a process interruption. It must never apply to a new plan.
    remove_if_present(&cursor).map_err(|_| "unavailable")?;
    durable::create_new(&destination, &bytes, "structural journal").map_err(|_| "unavailable")?;
    sync_path_parents(root, &destination).map_err(|_| "recoveryRequired")?;
    complete(root, &destination, journal).map_err(|error| match error {
        JournalError::Cancelled(cause) if matches!(*cause, JournalError::MovePathsChanged) => {
            "mutationConflict"
        }
        JournalError::Cancelled(_) => "unavailable",
        _ => "recoveryRequired",
    })
}

pub(super) fn recover(root: &Path) -> Result<bool, JournalError> {
    let journal_path = path(root)?;
    if !present_path(&journal_path)? {
        return Ok(false);
    }
    if !fs::symlink_metadata(&journal_path)?.is_file() {
        return Err(JournalError::NotRegular);
    }
    let bytes = File::open(&journal_path).and_then(|file| {
        let mut bytes = Vec::new();
        file.take(MAX_BYTES + 1).read_to_end(&mut bytes)?;
        Ok(bytes)
    })?;
    if bytes.len() as u64 > MAX_BYTES {
        return Err(JournalError::TooLarge);
    }
    let journal: Journal = serde_json::from_slice(&bytes).map_err(|_| JournalError::Invalid)?;
    validate(&journal)?;
    match complete(root, &journal_path, journal) {
        // The operation is gone as if it never began: there is nothing left to recover.
        Ok(()) | Err(JournalError::Cancelled(_)) => Ok(true),
        Err(error) => Err(error),
    }
}

fn cursor_path(root: &Path) -> Result<PathBuf, JournalError> {
    Ok(durable::guarded_path(
        root,
        CURSOR,
        "structural recovery cursor",
    )?)
}

fn remove_if_present(path: &Path) -> Result<(), JournalError> {
    match fs::remove_file(path) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error.into()),
    }
}

fn read_cursor(path: &Path, total: usize) -> Result<usize, JournalError> {
    if !present_path(path)? {
        return Ok(0);
    }
    let metadata = fs::symlink_metadata(path)?;
    if !metadata.is_file() || metadata.len() > 32 {
        return Err(JournalError::InvalidCursor);
    }
    let text = fs::read_to_string(path)?;
    text.parse::<usize>()
        .ok()
        .filter(|next| *next <= total)
        .ok_or(JournalError::InvalidCursor)
}

fn complete(root: &Path, journal_path: &Path, journal: Journal) -> Result<(), JournalError> {
    let cursor_path = cursor_path(root)?;
    let next = read_cursor(&cursor_path, journal.steps.len())?;
    if next > 0 && next < journal.steps.len() {
        verify_completed_moves(root, &journal.steps, next)?;
    }
    for (index, step) in journal.steps.iter().enumerate().skip(next) {
        // Check the moved tree once per rewrite batch and again before moving history.
        // On resume the cursor check above already verified the first pending step.
        if index > next
            && (matches!(step, Step::History { .. })
                || matches!(step, Step::Rewrite { .. })
                    && !matches!(journal.steps[index - 1], Step::Rewrite { .. }))
        {
            verify_completed_moves(root, &journal.steps, index)?;
        }
        if let Err(error) = apply(root, &journal.steps, index, step, index == 0) {
            if index == 0 && is_untouched(root, step) {
                close(journal_path, &cursor_path)?;
                return Err(JournalError::Cancelled(Box::new(error)));
            }
            return Err(error);
        }
        atomic_fs::atomic_write_bytes(&cursor_path, (index + 1).to_string().as_bytes())?;
    }
    close(journal_path, &cursor_path)
}

/// The item is still in its old place only, so nothing of the operation has happened.
fn is_untouched(root: &Path, first: &Step) -> bool {
    let Step::Move { from, to, .. } = first else {
        return false;
    };
    let exists = |relative: &str| guarded(root, relative).and_then(|path| exact_exists(&path));
    matches!((exists(from), exists(to)), (Ok(true), Ok(false)))
}

fn close(journal_path: &Path, cursor_path: &Path) -> Result<(), JournalError> {
    fs::remove_file(journal_path)?;
    durable::sync_directory(
        journal_path
            .parent()
            .ok_or(JournalError::MissingJournalParent)?,
    )?;
    remove_if_present(cursor_path)
}

pub(super) fn visible(relative: &str) -> bool {
    durable::relative_components(relative, "vault").is_ok_and(|parts| {
        parts.iter().all(|name| {
            !name.starts_with('.')
                && !crate::vault::scan::is_service_directory(&name.to_ascii_lowercase())
        })
    })
}

pub(super) fn refactor_path(relative: &str) -> bool {
    visible(relative) || relative.strip_prefix(".amby/archive/").is_some_and(visible)
}

fn data_path(relative: &str) -> bool {
    refactor_path(relative)
        || relative.rsplit_once('/').map_or_else(
            || stage_name(relative),
            |(dir, name)| visible(dir) && stage_name(name),
        )
}

fn stage_name(name: &str) -> bool {
    name.strip_prefix(STAGING_PREFIX)
        .is_some_and(|suffix| suffix.parse::<ulid::Ulid>().is_ok())
}

fn record_path(path: &str) -> bool {
    path.strip_prefix(".amby/archive/.meta/")
        .and_then(|name| name.strip_suffix(".json"))
        .is_some_and(durable::valid_operation_id)
}

fn valid_move_identity(identity: &MoveIdentity) -> bool {
    match identity {
        MoveIdentity::Note { id } => crate::frontmatter::is_amby_id(id),
        MoveIdentity::Manifest { id } => !id.trim().is_empty(),
        MoveIdentity::Directory {
            notes, manifests, ..
        } => {
            notes.iter().all(|(rel, id)| {
                durable::relative_components(rel, "moved note").is_ok()
                    && crate::frontmatter::is_amby_id(id)
            }) && manifests.iter().all(|(rel, id)| {
                durable::relative_components(rel, "moved manifest").is_ok() && !id.trim().is_empty()
            })
        }
    }
}

fn validate(journal: &Journal) -> Result<(), JournalError> {
    if !matches!(journal.version, 1 | 2) {
        return Err(JournalError::Unsupported);
    }
    for step in &journal.steps {
        let valid = match step {
            Step::Move {
                from,
                to,
                digest,
                identity,
            } => {
                from != to
                    && data_path(from)
                    && data_path(to)
                    && durable::valid_revision(digest)
                    && identity.as_ref().is_none_or(valid_move_identity)
            }
            Step::Rewrite {
                path,
                before,
                after,
                snapshot,
                ..
            } => {
                refactor_path(path)
                    && snapshot.parse::<ulid::Ulid>().is_ok()
                    && before != after
                    && (crate::vault::scan::is_markdown(Path::new(path))
                        || Path::new(path)
                            .extension()
                            .and_then(|ext| ext.to_str())
                            .is_some_and(|ext| {
                                matches!(ext, "canvas" | "excalidraw" | "json" | "database")
                            }))
            }
            Step::ArchiveRecord {
                path,
                before,
                after,
            } => record_path(path) && (before.is_some() != after.is_some()),
            Step::WorkspaceMetadata {
                path,
                before,
                after,
            } => {
                journal.version == 2
                    && matches!(path.as_str(), ".amby/icons.jsonl" | ".amby/favorites.jsonl")
                    && before != after
            }
            Step::History { changes } => changes
                .iter()
                .all(|(old, new)| visible(old) && visible(new)),
        };
        if !valid {
            return Err(JournalError::UnsafeStep);
        }
    }
    Ok(())
}

fn guarded(root: &Path, relative: &str) -> Result<PathBuf, JournalError> {
    Ok(durable::guarded_path(
        root,
        relative,
        "structural mutation",
    )?)
}

fn sync_path_parents(root: &Path, path: &Path) -> Result<(), JournalError> {
    let parent = path.parent().ok_or(JournalError::MissingParent)?;
    for directory in parent
        .ancestors()
        .take_while(|ancestor| ancestor.starts_with(root))
    {
        durable::sync_directory(directory)?;
    }
    Ok(())
}

/// `first`: nothing has happened yet, so an item that is not as planned can still be left alone.
/// Later the operation only goes forward, verifying identity before accepting a destination or
/// applying dependent rewrites and history moves.
fn apply(
    root: &Path,
    steps: &[Step],
    index: usize,
    step: &Step,
    first: bool,
) -> Result<(), JournalError> {
    match step {
        Step::Move {
            from: from_rel,
            to: to_rel,
            digest,
            identity,
        } => {
            let from = guarded(root, from_rel)?;
            let to = guarded(root, to_rel)?;
            match (exact_exists(&from)?, exact_exists(&to)?) {
                (true, false) => {
                    if first {
                        if fingerprint(&from)? != *digest {
                            return Err(JournalError::MovePathsChanged);
                        }
                    } else {
                        verify_move_path(
                            root,
                            steps,
                            index,
                            from_rel,
                            digest,
                            identity.as_ref(),
                            index,
                        )?;
                    }
                    let parent = to.parent().ok_or(JournalError::MissingDestinationParent)?;
                    fs::create_dir_all(parent)?;
                    atomic_fs::rename_no_replace(&from, &to)?;
                }
                // Moved before a stop; verify identity before accepting the destination.
                (false, true) => {
                    verify_move_path(root, steps, index, to_rel, digest, identity.as_ref(), index)?;
                }
                _ => return Err(JournalError::MovePathsChanged),
            }
            sync_path_parents(root, &to)?;
            Ok(durable::sync_directory(
                from.parent().ok_or(JournalError::MissingSourceParent)?,
            )?)
        }
        Step::Rewrite {
            path: relative,
            before,
            after,
            snapshot,
            rule,
        } => {
            let path = guarded(root, relative)?;
            rewrite(
                root,
                &path,
                relative,
                before,
                after,
                snapshot,
                rule.as_ref(),
            )?;
            Ok(durable::sync_directory(
                path.parent().ok_or(JournalError::MissingRewriteParent)?,
            )?)
        }
        Step::ArchiveRecord {
            path,
            before,
            after,
        } => {
            let path = guarded(root, path)?;
            let current = read_text(&path)?;
            if &current == after {
                return Ok(durable::sync_directory(
                    path.parent().ok_or(JournalError::MissingRecordParent)?,
                )?);
            }
            if &current != before {
                return Err(JournalError::ArchiveRecordChanged);
            }
            if let Some(after) = after {
                Ok(durable::create_new(
                    &path,
                    after.as_bytes(),
                    "archive record",
                )?)
            } else {
                fs::remove_file(&path)?;
                Ok(durable::sync_directory(
                    path.parent().ok_or(JournalError::MissingRecordParent)?,
                )?)
            }
        }
        Step::WorkspaceMetadata {
            path,
            before,
            after,
        } => {
            let path = guarded(root, path)?;
            if crate::icons_favorites::read_optional(&path)?.as_deref() == Some(after) {
                return sync_path_parents(root, &path);
            }
            Ok(crate::icons_favorites::replace_checked(
                &path,
                Some(before),
                after,
            )?)
        }
        Step::History { changes } => {
            let changes = changes
                .iter()
                .map(|(old, new)| crate::model::PathChange {
                    old_path: crate::bundle::path_string(&root.join(old)),
                    new_path: crate::bundle::path_string(&root.join(new)),
                })
                .collect::<Vec<_>>();
            history::move_snapshot_sources(root, &changes)?;
            Ok(())
        }
    }
}

/// How often a note is rewritten again when a program that does not know the text lock saves it
/// meanwhile.
const REWRITE_ATTEMPTS: usize = 8;

/// Publishes the planned text over the one it was made from. A note that holds another text by now
/// gets the same change in that text only when its identity matches and is unambiguous.
/// The caller holds the text lock.
fn rewrite(
    root: &Path,
    path: &Path,
    relative: &str,
    before: &str,
    after: &str,
    snapshot: &str,
    rule: Option<&RewriteRule>,
) -> Result<(), JournalError> {
    let planned = snapshot.parse::<ulid::Ulid>()?;
    let is_markdown = crate::vault::scan::is_markdown(path);
    let expected_note_id = is_markdown
        .then(|| {
            crate::frontmatter::parse_markdown(before)
                .note_id()
                .map(str::to_owned)
        })
        .flatten();
    let is_manifest = rule.is_some_and(RewriteRule::is_manifest);
    let expected_manifest_id = is_manifest.then(|| manifest_id_from_text(before)).flatten();
    for _ in 0..REWRITE_ATTEMPTS {
        let current = match (read_text(path), rule) {
            // Deleted meanwhile, or no longer text: no links to change (never skip a title or
            // manifest rewrite on a moved item).
            (Ok(None), Some(rule)) if !rule.has_title() && !rule.is_manifest() => return Ok(()),
            (Err(JournalError::Io(error)), Some(rule))
                if !rule.has_title()
                    && !rule.is_manifest()
                    && error.kind() == std::io::ErrorKind::InvalidData =>
            {
                return Ok(());
            }
            (Ok(Some(current)), _) => current,
            (Ok(None), _) => return Err(JournalError::RewriteSourceChanged),
            (Err(error), _) => return Err(error),
        };
        if current == after {
            return Ok(());
        }
        let (next, version) = if current == before {
            (after.to_owned(), planned)
        } else {
            let rule = rule.ok_or(JournalError::RewriteSourceChanged)?;
            if let Some(expected) = expected_note_id.as_deref() {
                if crate::frontmatter::parse_markdown(&current).note_id() != Some(expected)
                    || !unique_note_id(root, relative, expected)?
                {
                    return Err(JournalError::RewriteSourceChanged);
                }
            } else if rule.has_title() {
                // Without an `amby-id`, changed text cannot prove this is the renamed note.
                return Err(JournalError::RewriteSourceChanged);
            } else if is_manifest {
                match expected_manifest_id.as_deref() {
                    Some(expected)
                        if manifest_id_from_text(&current).as_deref() == Some(expected)
                            && unique_manifest_id(root, relative, expected)? => {}
                    _ => return Err(JournalError::RewriteSourceChanged),
                }
            } else if is_markdown {
                let parsed = crate::frontmatter::parse_markdown(&current);
                if parsed.id.is_some() || parsed.identity_error.is_some() {
                    return Err(JournalError::RewriteSourceChanged);
                }
            }
            match rule.render_again(path, &current, expected_note_id.as_deref()) {
                Some(next) => (next, ulid::Ulid::generate()),
                None => return Ok(()),
            }
        };
        history::snapshot_before_structural_write(root, path, next.as_bytes(), version)?;
        match atomic_fs::replace_checked(
            Some(root),
            path,
            Some(current.as_bytes()),
            next.as_bytes(),
            || Ok(()),
        ) {
            Ok(()) => return Ok(()),
            Err(atomic_fs::ReplaceError::Changed) => {}
            Err(atomic_fs::ReplaceError::Failed(error)) => return Err(error.into()),
        }
    }
    Err(JournalError::ChangedBeforePublication)
}

pub(super) fn read_text(path: &Path) -> Result<Option<String>, JournalError> {
    match fs::symlink_metadata(path) {
        Ok(metadata) if metadata.is_file() => Ok(Some(fs::read_to_string(path)?)),
        Ok(_) => Err(JournalError::ExpectedRegularFile),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.into()),
    }
}

/// Distinguish the exact spellings of case-only moves on insensitive volumes.
fn exact_exists(path: &Path) -> Result<bool, JournalError> {
    if !present_path(path)? {
        return Ok(false);
    }
    let parent = path.parent().ok_or(JournalError::MissingParent)?;
    let expected = path
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or(JournalError::InvalidFilename)?;
    for entry in fs::read_dir(parent)? {
        let name = entry?.file_name();
        if name
            .to_str()
            .is_some_and(|name| name.nfc().eq(expected.nfc()))
        {
            return Ok(true);
        }
    }
    Ok(false)
}

pub(super) fn movement(
    root: &Path,
    observed: &Path,
    from: &Path,
    to: &Path,
    case_only: bool,
) -> Result<Vec<Step>, JournalError> {
    movement_with_digest(
        root,
        from,
        to,
        case_only,
        fingerprint(observed)?,
        identity_of(observed),
    )
}

pub(super) fn movement_with_digest(
    root: &Path,
    from: &Path,
    to: &Path,
    case_only: bool,
    digest: String,
    identity: Option<MoveIdentity>,
) -> Result<Vec<Step>, JournalError> {
    if from == to {
        return Ok(Vec::new());
    }
    let step = |from: &Path, to: &Path| {
        Ok::<_, JournalError>(Step::Move {
            from: durable::relative_string(root, from, "source")?,
            to: durable::relative_string(root, to, "target")?,
            digest: digest.clone(),
            identity: identity.clone(),
        })
    };
    if case_only {
        let staging = from.with_file_name(format!("{STAGING_PREFIX}{}", ulid::Ulid::generate()));
        Ok(vec![step(from, &staging)?, step(&staging, to)?])
    } else {
        Ok(vec![step(from, to)?])
    }
}

/// Hash bytes and relative entry names without following symlinks. The root
/// entry has an empty relative name so a rename keeps its fingerprint.
pub(super) fn fingerprint(path: &Path) -> Result<String, JournalError> {
    let mut digest = Sha256::new();
    for entry in WalkDir::new(path)
        .follow_links(false)
        .follow_root_links(false)
        .sort_by_file_name()
    {
        let entry = entry?;
        if entry.depth() > 0 && crate::self_write::is_amby_temporary_file(entry.path()) {
            return Err(JournalError::UnpublishedWrite);
        }
        let relative = entry
            .path()
            .strip_prefix(path)?
            .to_str()
            .ok_or(JournalError::NonUtf8Path)?;
        digest.update((relative.len() as u64).to_le_bytes());
        digest.update(relative.as_bytes());
        if entry.file_type().is_dir() {
            digest.update(b"d");
        } else if entry.file_type().is_file() {
            digest.update(b"f");
            let mut file = File::open(entry.path())?;
            let mut contents = FileDigest(Sha256::new());
            std::io::copy(&mut file, &mut contents)?;
            digest.update(contents.0.finalize());
        } else {
            return Err(JournalError::SpecialFile);
        }
    }
    Ok(format!("{:x}", digest.finalize()))
}

struct FileDigest(Sha256);

impl Write for FileDigest {
    fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
        self.0.update(bytes);
        Ok(bytes.len())
    }

    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

#[cfg(test)]
#[path = "journal_error_tests.rs"]
mod error_tests;

#[cfg(test)]
mod tests {
    use super::*;

    struct TestVault(PathBuf);

    impl TestVault {
        fn new() -> Self {
            let directory =
                std::env::temp_dir().join(format!("amby-cli-{}", ulid::Ulid::generate()));
            fs::create_dir(&directory).unwrap();
            Self(directory.canonicalize().unwrap())
        }
    }

    impl Drop for TestVault {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn interrupted(vault: &TestVault) -> Journal {
        let root = &vault.0;
        let source = root.join("Original.md");
        let dest = root.join("Renamed.md");
        fs::write(&source, "Body\r\n").unwrap();
        let mut steps = movement(root, &source, &source, &dest, false).unwrap();
        steps.push(Step::Rewrite {
            path: "Renamed.md".into(),
            before: "Body\r\n".into(),
            after: "Updated\r\n".into(),
            snapshot: ulid::Ulid::generate().to_string(),
            rule: None,
        });
        let record = Journal { version: 1, steps };
        durable::create_new(
            &path(root).unwrap(),
            &packed(&record).unwrap(),
            "test journal",
        )
        .unwrap();
        apply(root, &record.steps, 0, &record.steps[0], true).unwrap();
        record
    }

    #[test]
    fn desktop_activation_replays_a_move_published_before_its_checkpoint() {
        let vault = TestVault::new();
        interrupted(&vault);
        assert_eq!(
            crate::recovery::sweep_expired_recovery(&vault.0).unwrap(),
            0
        );
        assert!(present(&vault.0).unwrap());
        let context = crate::vault_context::VaultContext::default();
        let _lease = context.reserve_desktop(&vault.0).unwrap();
        crate::vault_context::recover_before_load(&vault.0).unwrap();

        assert!(!vault.0.join("Original.md").exists());
        assert_eq!(
            fs::read(vault.0.join("Renamed.md")).unwrap(),
            b"Updated\r\n"
        );
        assert!(!present(&vault.0).unwrap());
        assert!(!super::super::recover_desktop(&vault.0).unwrap());
    }

    #[test]
    fn index_refresh_does_not_assign_identities_during_pending_recovery() {
        let vault = TestVault::new();
        interrupted(&vault);
        let connection = crate::vault_index::open_connection(&vault.0).unwrap();
        let error = crate::vault_index::sync_vault(&connection, &vault.0).unwrap_err();
        assert_eq!(error.to_string(), "recoveryRequired");
        assert_eq!(fs::read(vault.0.join("Renamed.md")).unwrap(), b"Body\r\n");
        assert!(recover(&vault.0).unwrap());
    }

    #[test]
    fn recovery_preserves_an_external_edit_and_keeps_the_journal() {
        let vault = TestVault::new();
        interrupted(&vault);
        let dest = vault.0.join("Renamed.md");
        fs::write(&dest, "External edit").unwrap();
        assert_eq!(super::super::recover(&vault.0), Err("recoveryRequired"));
        assert_eq!(fs::read_to_string(dest).unwrap(), "External edit");
        assert!(present(&vault.0).unwrap());

        use crate::note_edit::{Edit, EditKind};
        let edit = Edit::prepare(&vault.0, "Renamed.md", None, EditKind::Append, "More").unwrap();
        assert_eq!(edit.commit(&vault.0, None, false), Err("recoveryRequired"));
    }

    #[test]
    fn a_snapshot_published_before_the_rewrite_is_reused() {
        let vault = TestVault::new();
        let record = interrupted(&vault);
        let path = vault.0.join("Renamed.md");
        let Step::Rewrite {
            after, snapshot, ..
        } = &record.steps[1]
        else {
            panic!("expected a rewrite");
        };
        let id = snapshot.parse::<ulid::Ulid>().unwrap();
        history::snapshot_before_structural_write(&vault.0, &path, after.as_bytes(), id).unwrap();
        assert!(recover(&vault.0).unwrap());

        let entries = history::list_snapshots(&vault.0, &path).unwrap();
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].id, *snapshot);
    }

    #[test]
    fn recovery_rejects_unsafe_paths_before_applying_any_step() {
        let vault = TestVault::new();
        let mut record = interrupted(&vault);
        record.steps.push(Step::Rewrite {
            path: "../escaped.md".into(),
            before: "External".into(),
            after: "Overwritten".into(),
            snapshot: ulid::Ulid::generate().to_string(),
            rule: None,
        });
        atomic_fs::atomic_write_bytes(&path(&vault.0).unwrap(), &packed(&record).unwrap()).unwrap();
        assert!(recover(&vault.0)
            .unwrap_err()
            .to_string()
            .contains("Unsafe"));
        assert_eq!(fs::read(vault.0.join("Renamed.md")).unwrap(), b"Body\r\n");
    }
}
