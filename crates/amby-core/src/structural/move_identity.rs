//! Verify moved files and directory contents when a structural journal resumes.
//! Exact bytes cover unchanged files and known post-states. An external edit
//! needs a stable, unambiguous identity before dependent changes may continue.
use super::*;
use std::collections::{HashMap, HashSet};
use std::io::{BufRead, BufReader};

const MAX_FRONTMATTER_SCAN_BYTES: usize = 1024 * 1024;

pub(super) fn manifest_id_from_text(text: &str) -> Option<String> {
    let value: serde_json::Value = serde_json::from_str(text).ok()?;
    value
        .as_object()?
        .get("id")?
        .as_str()
        .map(str::trim)
        .filter(|id| !id.is_empty())
        .map(str::to_owned)
}

fn read_note_id_prefix(path: &Path) -> std::io::Result<Option<String>> {
    let file = File::open(path)?;
    let mut reader = BufReader::new(file);
    let mut header = String::new();
    let mut first = true;
    let mut closed = false;
    loop {
        if header.len() >= MAX_FRONTMATTER_SCAN_BYTES {
            let full = fs::read_to_string(path)?;
            return Ok(crate::frontmatter::parse_markdown(&full)
                .note_id()
                .map(str::to_owned));
        }
        let mut line = String::new();
        match reader.read_line(&mut line) {
            Ok(0) => break,
            Ok(_) => {}
            Err(error) if error.kind() == std::io::ErrorKind::InvalidData => return Ok(None),
            Err(error) => return Err(error),
        }
        if first {
            first = false;
            let without_bom = line.strip_prefix('\u{feff}').unwrap_or(&line);
            if !matches!(without_bom, "---\n" | "---\r\n") {
                return Ok(None);
            }
            header.push_str(&line);
            continue;
        }
        header.push_str(&line);
        let trimmed = line.strip_suffix('\n').unwrap_or(&line);
        let trimmed = trimmed.strip_suffix('\r').unwrap_or(trimmed);
        if trimmed == "---" {
            closed = true;
            break;
        }
    }
    if !closed {
        return Ok(None);
    }
    Ok(crate::frontmatter::parse_markdown(&header)
        .note_id()
        .map(str::to_owned))
}

pub(in crate::structural) fn identity_of(path: &Path) -> Option<MoveIdentity> {
    let metadata = fs::symlink_metadata(path).ok()?;
    if metadata.is_file() {
        if crate::vault::scan::is_markdown(path) {
            let id = read_note_id_prefix(path).ok()??;
            return Some(MoveIdentity::Note { id });
        }
        if crate::database::discovery::is_manifest_file_candidate(path) {
            let text = fs::read_to_string(path).ok()?;
            let id = manifest_id_from_text(&text)?;
            return Some(MoveIdentity::Manifest { id });
        }
        return None;
    }
    if metadata.is_dir() {
        let mut notes = Vec::new();
        let mut manifests = Vec::new();
        let mut has_unidentified_notes = false;
        for entry in WalkDir::new(path)
            .follow_links(false)
            .follow_root_links(false)
            .sort_by_file_name()
        {
            let entry = entry.ok()?;
            if !entry.file_type().is_file() || crate::vault::scan::is_companion_file(entry.path()) {
                continue;
            }
            let rel = entry
                .path()
                .strip_prefix(path)
                .ok()?
                .to_str()?
                .replace('\\', "/");
            if crate::vault::scan::is_markdown(entry.path()) {
                match read_note_id_prefix(entry.path()).ok()? {
                    Some(id) => notes.push((rel, id)),
                    None => has_unidentified_notes = true,
                }
            } else if crate::database::discovery::is_manifest_file_candidate(entry.path()) {
                if let Some(id) = fs::read_to_string(entry.path())
                    .ok()
                    .and_then(|text| manifest_id_from_text(&text))
                {
                    manifests.push((rel, id));
                }
            }
        }
        if notes.is_empty() && manifests.is_empty() {
            return None;
        }
        return Some(MoveIdentity::Directory {
            notes,
            manifests,
            has_unidentified_notes,
        });
    }
    None
}

pub(super) fn unique_note_id(
    root: &Path,
    target_rel: &str,
    expected_id: &str,
) -> Result<bool, JournalError> {
    for entry in WalkDir::new(root)
        .follow_links(false)
        .follow_root_links(false)
        .into_iter()
        .filter_entry(crate::vault::scan::should_descend)
    {
        let Ok(entry) = entry else {
            continue;
        };
        if !entry.file_type().is_file() {
            continue;
        }
        let path = entry.path();
        if !crate::vault::scan::is_markdown(path)
            || crate::vault::scan::is_companion_file(path)
            || crate::vault::scan::file_name(path).starts_with('.')
        {
            continue;
        }
        let Ok(relative) = path.strip_prefix(root) else {
            continue;
        };
        let rel = crate::vault::scan::normalize_rel_path(relative);
        if rel.nfc().eq(target_rel.nfc()) || crate::index::identity::is_sync_conflict_copy(&rel) {
            continue;
        }
        if matches!(read_note_id_prefix(path), Ok(Some(id)) if id == expected_id) {
            return Ok(false);
        }
    }
    Ok(true)
}

pub(super) fn unique_manifest_id(
    root: &Path,
    target_rel: &str,
    expected_id: &str,
) -> Result<bool, JournalError> {
    for entry in WalkDir::new(root)
        .follow_links(false)
        .follow_root_links(false)
        .into_iter()
        .filter_entry(crate::vault::scan::should_descend)
    {
        let Ok(entry) = entry else {
            continue;
        };
        if !entry.file_type().is_file() {
            continue;
        }
        let path = entry.path();
        if !crate::database::discovery::is_manifest_file_candidate(path)
            || crate::vault::scan::is_companion_file(path)
        {
            continue;
        }
        let Ok(relative) = path.strip_prefix(root) else {
            continue;
        };
        let rel = crate::vault::scan::normalize_rel_path(relative);
        if rel.nfc().eq(target_rel.nfc()) {
            continue;
        }
        if fs::read_to_string(path)
            .ok()
            .and_then(|text| manifest_id_from_text(&text))
            .as_deref()
            == Some(expected_id)
        {
            return Ok(false);
        }
    }
    Ok(true)
}

fn single_file_fingerprint(bytes: &[u8]) -> String {
    let mut digest = Sha256::new();
    digest.update(0u64.to_le_bytes());
    digest.update(b"f");
    digest.update(Sha256::digest(bytes));
    format!("{:x}", digest.finalize())
}

fn single_file_digest_matches(
    path: &Path,
    rel: &str,
    move_digest: &str,
    steps: &[Step],
    move_index: usize,
    up_to_index: usize,
) -> Result<bool, JournalError> {
    let actual = fingerprint(path)?;
    if actual == move_digest {
        return Ok(true);
    }
    for step in steps
        .iter()
        .take(up_to_index.saturating_add(1).min(steps.len()))
        .skip(move_index.saturating_add(1))
    {
        if let Step::Rewrite {
            path: rewrite_path,
            after,
            ..
        } = step
        {
            if rewrite_path == rel && actual == single_file_fingerprint(after.as_bytes()) {
                return Ok(true);
            }
        }
    }
    Ok(false)
}

fn follow_move_chain(
    root: &Path,
    steps: &[Step],
    start_after: usize,
    initial: &str,
    up_to_index: usize,
) -> String {
    let mut current = initial.to_owned();
    let mut seen = HashSet::new();
    seen.insert(current.clone());
    loop {
        let next = steps
            .iter()
            .enumerate()
            .skip(start_after + 1)
            .find_map(|(k, step)| {
                let Step::Move { from, to, .. } = step else {
                    return None;
                };
                if from != &current || seen.contains(to) {
                    return None;
                }
                if k < up_to_index
                    || (guarded(root, from).and_then(|p| exact_exists(&p)).ok() == Some(false)
                        && guarded(root, to).and_then(|p| exact_exists(&p)).ok() == Some(true))
                {
                    Some(to.clone())
                } else {
                    None
                }
            });
        let Some(next) = next else {
            break;
        };
        seen.insert(next.clone());
        current = next;
    }
    current
}

fn derive_move_identity(
    steps: &[Step],
    move_index: usize,
    explicit: Option<&MoveIdentity>,
) -> Option<MoveIdentity> {
    if let Some(identity) = explicit {
        return Some(identity.clone());
    }
    // Compatibility for older journals that omit `Move.identity`: follow the move chain to find a
    // matching rewrite step whose `before` payload establishes the moved item's identity.
    let Step::Move { to, .. } = steps.get(move_index)? else {
        return None;
    };
    let mut targets = vec![to.as_str()];
    for step in steps.iter().skip(move_index + 1) {
        if let Step::Move { from, to: next, .. } = step {
            if targets.contains(&from.as_str()) && !targets.contains(&next.as_str()) {
                targets.push(next.as_str());
            }
        }
    }
    for step in steps.iter().skip(move_index + 1) {
        let Step::Rewrite {
            path, before, rule, ..
        } = step
        else {
            continue;
        };
        if !targets.contains(&path.as_str()) {
            continue;
        }
        if crate::vault::scan::is_markdown(Path::new(path)) {
            if let Some(id) = crate::frontmatter::parse_markdown(before).note_id() {
                return Some(MoveIdentity::Note { id: id.to_owned() });
            }
        } else if rule.as_ref().is_some_and(RewriteRule::is_manifest) {
            if let Some(id) = manifest_id_from_text(before) {
                return Some(MoveIdentity::Manifest { id });
            }
        }
    }
    None
}

fn directory_fingerprint_with_overrides(
    root: &Path,
    target: &Path,
    dir_rel: &str,
    steps: &[Step],
    move_index: usize,
    up_to_index: usize,
) -> Result<Option<String>, JournalError> {
    let prefix = format!("{dir_rel}/");
    let mut reverse_moves = HashMap::<String, String>::new();
    let mut rewrites = HashMap::<String, (&str, &str)>::new();
    for (step_index, step) in steps
        .iter()
        .enumerate()
        .take(up_to_index.saturating_add(1).min(steps.len()))
        .skip(move_index.saturating_add(1))
    {
        match step {
            Step::Move { from, to, .. } => {
                if let (Some(from_sub), Some(to_sub)) =
                    (from.strip_prefix(&prefix), to.strip_prefix(&prefix))
                {
                    if step_index < up_to_index
                        || (guarded(root, from).and_then(|p| exact_exists(&p)).ok() == Some(false)
                            && guarded(root, to).and_then(|p| exact_exists(&p)).ok() == Some(true))
                    {
                        reverse_moves.insert(to_sub.to_owned(), from_sub.to_owned());
                    }
                }
            }
            Step::Rewrite {
                path,
                before,
                after,
                ..
            } => {
                if let Some(sub) = path.strip_prefix(&prefix) {
                    rewrites.insert(sub.to_owned(), (before.as_str(), after.as_str()));
                }
            }
            _ => {}
        }
    }
    if reverse_moves.is_empty() && rewrites.is_empty() {
        return Ok(None);
    }

    let mut entries = Vec::<(String, bool, Option<[u8; 32]>)>::new();
    for entry in WalkDir::new(target)
        .follow_links(false)
        .follow_root_links(false)
    {
        let entry = entry?;
        let raw_rel = entry
            .path()
            .strip_prefix(target)?
            .to_str()
            .ok_or(JournalError::NonUtf8Path)?
            .replace('\\', "/");
        if entry.depth() > 0
            && crate::self_write::is_amby_temporary_file(entry.path())
            && !reverse_moves.contains_key(&raw_rel)
        {
            return Ok(None);
        }
        let mut mapped = raw_rel.clone();
        for _ in 0..=reverse_moves.len() {
            if let Some(prev) = reverse_moves.get(&mapped) {
                mapped = prev.clone();
            } else {
                break;
            }
        }
        if entry.file_type().is_dir() {
            entries.push((mapped, true, None));
        } else if entry.file_type().is_file() {
            let content_hash = if let Some((before, after)) = rewrites.get(&raw_rel) {
                let bytes = fs::read(entry.path())?;
                if bytes == after.as_bytes() {
                    Sha256::digest(before.as_bytes()).into()
                } else {
                    Sha256::digest(&bytes).into()
                }
            } else {
                let mut file = File::open(entry.path())?;
                let mut contents = FileDigest(Sha256::new());
                std::io::copy(&mut file, &mut contents)?;
                contents.0.finalize().into()
            };
            entries.push((mapped, false, Some(content_hash)));
        } else {
            return Ok(None);
        }
    }
    entries.sort_by(|left, right| left.0.split('/').cmp(right.0.split('/')));
    let mut digest = Sha256::new();
    for (relative, is_dir, content_hash) in entries {
        // Match journal::fingerprint, which hashes platform-native path separators.
        let hashed_rel = if cfg!(windows) {
            relative.replace('/', "\\")
        } else {
            relative
        };
        digest.update((hashed_rel.len() as u64).to_le_bytes());
        digest.update(hashed_rel.as_bytes());
        if is_dir {
            digest.update(b"d");
        } else if let Some(hash) = content_hash {
            digest.update(b"f");
            digest.update(hash);
        }
    }
    Ok(Some(format!("{:x}", digest.finalize())))
}

fn child_matches_journal_bytes(
    child_path: &Path,
    child_rel: &str,
    steps: &[Step],
    move_index: usize,
    up_to_index: usize,
) -> Result<bool, JournalError> {
    let actual = fingerprint(child_path)?;
    for step in steps
        .iter()
        .take(up_to_index.saturating_add(1).min(steps.len()))
        .skip(move_index.saturating_add(1))
    {
        match step {
            Step::Move { to, digest, .. } if to == child_rel && actual == *digest => {
                return Ok(true);
            }
            Step::Rewrite {
                path,
                before,
                after,
                ..
            } if path == child_rel
                && (actual == single_file_fingerprint(before.as_bytes())
                    || actual == single_file_fingerprint(after.as_bytes())) =>
            {
                return Ok(true);
            }
            _ => {}
        }
    }
    Ok(false)
}

pub(super) fn verify_move_path(
    root: &Path,
    steps: &[Step],
    move_index: usize,
    target_rel: &str,
    digest: &str,
    explicit_identity: Option<&MoveIdentity>,
    up_to_index: usize,
) -> Result<(), JournalError> {
    let target = guarded(root, target_rel)?;
    if !exact_exists(&target)? {
        return Err(JournalError::MovePathsChanged);
    }
    let metadata = fs::symlink_metadata(&target)?;
    if metadata.is_file() {
        if single_file_digest_matches(&target, target_rel, digest, steps, move_index, up_to_index)?
        {
            return Ok(());
        }
        let Some(identity) = derive_move_identity(steps, move_index, explicit_identity) else {
            return Err(JournalError::MovePathsChanged);
        };
        match identity {
            MoveIdentity::Note { id } => {
                if read_note_id_prefix(&target)?.as_deref() != Some(id.as_str())
                    || !unique_note_id(root, target_rel, &id)?
                {
                    return Err(JournalError::MovePathsChanged);
                }
                Ok(())
            }
            MoveIdentity::Manifest { id } => {
                let text = read_text(&target)?.ok_or(JournalError::MovePathsChanged)?;
                if manifest_id_from_text(&text).as_deref() != Some(id.as_str())
                    || !unique_manifest_id(root, target_rel, &id)?
                {
                    return Err(JournalError::MovePathsChanged);
                }
                Ok(())
            }
            MoveIdentity::Directory { .. } => Err(JournalError::MovePathsChanged),
        }
    } else if metadata.is_dir() {
        if fingerprint(&target)? == *digest {
            return Ok(());
        }
        if directory_fingerprint_with_overrides(
            root,
            &target,
            target_rel,
            steps,
            move_index,
            up_to_index,
        )?
        .as_deref()
            == Some(digest)
        {
            return Ok(());
        }
        let Some(MoveIdentity::Directory {
            notes,
            manifests,
            has_unidentified_notes: false,
        }) = explicit_identity
        else {
            return Err(JournalError::MovePathsChanged);
        };
        if notes.is_empty() && manifests.is_empty() {
            return Err(JournalError::MovePathsChanged);
        }
        for (rel, expected_id) in notes {
            let initial = format!("{target_rel}/{rel}");
            let current_rel = follow_move_chain(root, steps, move_index, &initial, up_to_index);
            let child = guarded(root, &current_rel)?;
            if !exact_exists(&child)? || !fs::symlink_metadata(&child)?.is_file() {
                return Err(JournalError::MovePathsChanged);
            }
            if read_note_id_prefix(&child)?.as_deref() != Some(expected_id.as_str()) {
                return Err(JournalError::MovePathsChanged);
            }
            if !child_matches_journal_bytes(&child, &current_rel, steps, move_index, up_to_index)?
                && !unique_note_id(root, &current_rel, expected_id)?
            {
                return Err(JournalError::MovePathsChanged);
            }
        }
        for (rel, expected_id) in manifests {
            let initial = format!("{target_rel}/{rel}");
            let current_rel = follow_move_chain(root, steps, move_index, &initial, up_to_index);
            let child = guarded(root, &current_rel)?;
            if !exact_exists(&child)? || !fs::symlink_metadata(&child)?.is_file() {
                return Err(JournalError::MovePathsChanged);
            }
            let text = read_text(&child)?.ok_or(JournalError::MovePathsChanged)?;
            if manifest_id_from_text(&text).as_deref() != Some(expected_id.as_str()) {
                return Err(JournalError::MovePathsChanged);
            }
            if !child_matches_journal_bytes(&child, &current_rel, steps, move_index, up_to_index)?
                && !unique_manifest_id(root, &current_rel, expected_id)?
            {
                return Err(JournalError::MovePathsChanged);
            }
        }
        Ok(())
    } else {
        Err(JournalError::MovePathsChanged)
    }
}

pub(super) fn verify_completed_moves(
    root: &Path,
    steps: &[Step],
    next: usize,
) -> Result<(), JournalError> {
    for (index, step) in steps.iter().enumerate().take(next) {
        let Step::Move {
            to,
            digest,
            identity,
            ..
        } = step
        else {
            continue;
        };
        // A later move from `to` (such as a case-only staging step) supersedes this path.
        let superseded = steps
            .iter()
            .enumerate()
            .skip(index + 1)
            .any(|(later, step)| {
                let Step::Move {
                    from, to: next_to, ..
                } = step
                else {
                    return false;
                };
                if from != to {
                    return false;
                }
                if later < next {
                    return true;
                }
                later == next
                    && guarded(root, to).and_then(|p| exact_exists(&p)).ok() == Some(false)
                    && guarded(root, next_to).and_then(|p| exact_exists(&p)).ok() == Some(true)
            });
        if superseded {
            continue;
        }
        verify_move_path(root, steps, index, to, digest, identity.as_ref(), next)?;
    }
    Ok(())
}
