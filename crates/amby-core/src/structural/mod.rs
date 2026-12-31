//! Journaled structural operations for the CLI. The desktop and CLI hold the same
//! process lease. Repairs use a versioned journal shared by both entry points.

mod journal;
mod plan;
mod rewrite_rule;

use std::fs::{File, TryLockError};
use std::path::Path;

use serde::{Deserialize, Serialize};

pub use crate::database::recovery_scope::StructuralGuard;

#[derive(Clone, Copy)]
pub enum Operation<'a> {
    Rename { path: &'a str, name: &'a str },
    Move { path: &'a str, folder: &'a str },
    Archive { path: &'a str },
    Restore { path: &'a str },
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Outcome {
    pub source: String,
    pub destination: String,
    pub rewritten_paths: Vec<String>,
    pub dry_run: bool,
}

pub fn try_lease(root: &Path) -> Result<File, &'static str> {
    let file =
        crate::paths::open_vault_lock(root, ".amby/operation.lock").map_err(|_| "unavailable")?;
    // A process that is being started holds a copy of every open file for a moment, so a lease that
    // was just given back can still look taken.
    for _ in 0..5 {
        match file.try_lock() {
            Ok(()) => return Ok(file),
            Err(TryLockError::WouldBlock) => {
                std::thread::sleep(std::time::Duration::from_millis(10));
            }
            Err(TryLockError::Error(_)) => return Err("unavailable"),
        }
    }
    Err("vaultBusy")
}

/// Used by desktop activation while holding the vault's process lease.
pub fn recover_desktop(root: &Path) -> Result<bool, String> {
    let resume = || {
        if !journal::present(root)? {
            return Ok(false);
        }
        let _text = crate::paths::lock_text_write(root)?;
        journal::recover(root)
    };
    resume().map_err(|error: journal::JournalError| format!("vaultRecoveryRequired: {error}"))
}

pub fn ensure_clean_for_text_edit(root: &Path) -> Result<(), &'static str> {
    let root = root.canonicalize().map_err(|_| "recoveryRequired")?;
    match journal::present(&root) {
        Ok(false) => Ok(()),
        Ok(true) | Err(_) => Err("recoveryRequired"),
    }
}

pub fn recover(root: &Path) -> Result<bool, &'static str> {
    let _lease = try_lease(root)?;
    let pending = journal::present(root).map_err(|_| "recoveryRequired")?;
    crate::vault_context::recover_before_load(root).map_err(|_| "recoveryRequired")?;
    Ok(pending)
}

/// True when the pending structural journal names `relative`, or cannot be read
/// (then it is treated as naming everything). The journal owns those files.
pub(crate) fn journal_mentions(root: &Path, relative: &str) -> bool {
    journal::mentions(root, relative)
}

/// Check for a structural journal without opening a lock or resuming recovery.
pub fn recovery_pending(root: &Path) -> Result<bool, &'static str> {
    journal::present(root).map_err(|_| "recoveryRequired")
}

pub fn archive_list(root: &Path) -> Result<Vec<crate::archive::ArchiveEntry>, &'static str> {
    crate::paths::confine_rel_no_symlinks(root, ".amby/archive/.meta")
        .map_err(|_| "accessDenied")?;
    Ok(crate::archive::list(root))
}

pub fn execute(
    root: &Path,
    operation: Operation<'_>,
    dry_run: bool,
) -> Result<Outcome, &'static str> {
    if dry_run {
        ensure_clean_for_text_edit(root)?;
        let (mut outcome, _) = plan::prepare(root, operation)?;
        outcome.dry_run = true;
        return Ok(outcome);
    }
    let _lease = try_lease(root)?;
    // The shared activation recovery phase stops before assigning identities.
    crate::vault_context::recover_before_load(root).map_err(|_| "recoveryRequired")?;
    execute_active(root, operation, |_| {})
}

/// The desktop caller holds the process lease and its mutation gate. It
/// resolves any prior structural journal before invoking this operation.
pub fn execute_active(
    root: &Path,
    operation: Operation<'_>,
    before_publish: impl FnOnce(&[crate::model::PathChange]),
) -> Result<Outcome, &'static str> {
    execute_with_scope(root, operation, None, false, before_publish)
}

pub(crate) fn execute_granted(
    root: &Path,
    operation: Operation<'_>,
    scope: &Path,
    dry_run: bool,
    before_publish: impl FnOnce(&[crate::model::PathChange]),
) -> Result<Outcome, &'static str> {
    execute_with_scope(root, operation, Some(scope), dry_run, before_publish)
}

fn execute_with_scope(
    root: &Path,
    operation: Operation<'_>,
    scope: Option<&Path>,
    dry_run: bool,
    before_publish: impl FnOnce(&[crate::model::PathChange]),
) -> Result<Outcome, &'static str> {
    let _text = (!dry_run)
        .then(|| crate::paths::lock_text_write(root))
        .transpose()
        .map_err(|_| "unavailable")?;
    ensure_clean_for_text_edit(root)?;
    if !dry_run && matches!(operation, Operation::Rename { .. } | Operation::Move { .. }) {
        crate::icons_favorites::migrate_under_lock(root).map_err(|_| "unavailable")?;
    }
    let restored = matches!(operation, Operation::Restore { .. });
    let (mut outcome, steps) = plan::prepare(root, operation)?;
    let restored = restored.then(|| outcome.source.clone());
    if let Some(guard) = StructuralGuard::load(root) {
        if guard.blocks(&outcome.source)
            || guard.blocks(&outcome.destination)
            || steps.iter().any(|step| match step {
                journal::Step::Move { from, to, .. } => guard.blocks(from) || guard.blocks(to),
                _ => false,
            })
        {
            return Err("recoveryRequired");
        }
    }
    if let Some(scope) = scope {
        // Tool output includes the affected-path list. Keep it within the
        // response budget before publishing anything.
        if serde_json::to_vec(&outcome)
            .map_err(|_| "operationTooLarge")?
            .len()
            > 100 * 1024
        {
            return Err("operationTooLarge");
        }
        // The two roots cover every member moved with a folder or bundle.
        // Archive source/destination use the path at its logical vault location.
        let allowed = |path: &str| {
            let logical = path.strip_prefix(".amby/archive/").unwrap_or(path);
            root.join(logical).starts_with(scope)
        };
        if scope != root
            && (!allowed(&outcome.source)
                || !allowed(&outcome.destination)
                || outcome.rewritten_paths.iter().any(|path| !allowed(path)))
        {
            return Err("outsideWriteScope");
        }
    }
    outcome.dry_run = dry_run;
    if dry_run {
        return Ok(outcome);
    }
    if !steps.is_empty() {
        let moves = steps.iter().find_map(|step| match step {
            journal::Step::History { changes } => Some(
                changes
                    .iter()
                    .map(|(old, new)| crate::model::PathChange {
                        old_path: crate::bundle::path_string(&root.join(old)),
                        new_path: crate::bundle::path_string(&root.join(new)),
                    })
                    .collect::<Vec<_>>(),
            ),
            _ => None,
        });
        before_publish(moves.as_deref().unwrap_or_default());
        journal::start(root, steps)?;
        if let Some(id) = restored {
            crate::archive::release_empty_dirs(root, &id, Some(&outcome.destination));
        }
    }
    Ok(outcome)
}

#[cfg(test)]
mod outside_saves_tests;

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::PathBuf;

    struct TestVault(PathBuf);

    impl TestVault {
        /// A vault with a bundle `Project/` (text, canvas and a child note) and a plain note.
        fn new(supernotes: bool) -> Self {
            let directory =
                std::env::temp_dir().join(format!("amby-bundle-ops-{}", ulid::Ulid::generate()));
            fs::create_dir_all(directory.join("Project")).unwrap();
            fs::create_dir_all(directory.join("Other")).unwrap();
            fs::create_dir_all(directory.join(".amby")).unwrap();
            fs::write(directory.join("Project/Project.md"), "# Project\n").unwrap();
            fs::write(directory.join("Project/Project.canvas"), "{}").unwrap();
            fs::write(directory.join("Project/Child.md"), "# Child\n").unwrap();
            fs::write(directory.join("Plain.md"), "# Plain\n").unwrap();
            let modules = if supernotes {
                r#"["amby.supernotes","amby.databases"]"#
            } else {
                r#"["amby.databases"]"#
            };
            fs::write(
                directory.join(".amby/workspace.json"),
                format!(
                    r#"{{"profile":{{"id":"custom","catalogRevision":"2026-11-21"}},"enabledModules":{modules}}}"#
                ),
            )
            .unwrap();
            Self(directory.canonicalize().unwrap())
        }
    }

    impl Drop for TestVault {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn archiving_a_bundle_text_takes_the_whole_bundle_only_with_supernotes() {
        let on = TestVault::new(true);
        let outcome = execute(
            &on.0,
            Operation::Archive {
                path: "Project/Project.md",
            },
            true,
        )
        .unwrap();
        assert_eq!(outcome.source, "Project");

        let off = TestVault::new(false);
        let outcome = execute(
            &off.0,
            Operation::Archive {
                path: "Project/Project.md",
            },
            true,
        )
        .unwrap();
        assert_eq!(outcome.source, "Project/Project.md");
    }

    #[test]
    fn archiving_a_file_with_supernotes_off_leaves_the_rest_of_the_folder() {
        let off = TestVault::new(false);
        execute(
            &off.0,
            Operation::Archive {
                path: "Project/Project.md",
            },
            false,
        )
        .unwrap();
        assert!(!off.0.join("Project/Project.md").exists());
        assert!(off.0.join("Project/Project.canvas").exists());
        assert_eq!(
            fs::read_to_string(off.0.join("Project/Child.md")).unwrap(),
            "# Child\n"
        );
    }

    #[test]
    fn a_bundle_file_is_not_renamed_or_moved_alone_with_supernotes_off() {
        let off = TestVault::new(false);
        let rename = Operation::Rename {
            path: "Project/Project.md",
            name: "Renamed",
        };
        let relocate = Operation::Move {
            path: "Project/Project.md",
            folder: "Other",
        };
        assert_eq!(execute(&off.0, rename, true).err(), Some("moduleDisabled"));
        assert_eq!(
            execute(&off.0, relocate, true).err(),
            Some("moduleDisabled")
        );
        assert_eq!(execute(&off.0, rename, false).err(), Some("moduleDisabled"));
        assert!(off.0.join("Project/Project.md").is_file());

        let on = TestVault::new(true);
        assert!(execute(&on.0, rename, true).is_ok());
        assert!(execute(&on.0, relocate, true).is_ok());
    }

    #[test]
    fn the_folder_row_and_plain_notes_keep_working_with_supernotes_off() {
        let off = TestVault::new(false);
        let outcome = execute(
            &off.0,
            Operation::Rename {
                path: "Project",
                name: "Renamed",
            },
            true,
        )
        .unwrap();
        assert_eq!(outcome.destination, "Renamed");
        let outcome = execute(
            &off.0,
            Operation::Move {
                path: "Plain.md",
                folder: "Other",
            },
            true,
        )
        .unwrap();
        assert_eq!(outcome.destination, "Other/Plain.md");
        assert!(execute(
            &off.0,
            Operation::Rename {
                path: "Plain.md",
                name: "Fresh"
            },
            true
        )
        .is_ok());
    }

    #[test]
    fn restoring_the_last_file_brings_the_empty_folders_back() {
        let vault = TestVault::new(false);
        let root = vault.0.canonicalize().unwrap();
        fs::create_dir_all(root.join("Folder/Empty")).unwrap();
        fs::write(root.join("Folder/Only.md"), "# Only\n").unwrap();
        execute(&root, Operation::Archive { path: "Folder" }, false).unwrap();
        assert!(!root.join("Folder").exists());
        let path = "Folder/Only.md";
        execute(&root, Operation::Restore { path }, false).unwrap();
        assert!(root.join(path).is_file());
        assert!(root.join("Folder/Empty").is_dir());
        assert!(!root.join(".amby/archive/Folder").exists());
    }

    // ----- card 0txrqc: the CLI keeps the vault path too -----

    /// `Folder` archived twice: the second lies in the archive as `Folder 2`.
    fn archived_twice() -> (TestVault, PathBuf) {
        let vault = TestVault::new(false);
        let root = vault.0.canonicalize().unwrap();
        for text in ["first", "second"] {
            fs::create_dir_all(root.join("Folder/sub")).unwrap();
            fs::create_dir_all(root.join("Folder/Empty")).unwrap();
            fs::write(root.join("Folder/sub/n.md"), text).unwrap();
            execute(&root, Operation::Archive { path: "Folder" }, false).unwrap();
        }
        (vault, root)
    }

    fn restored_to(root: &Path, path: &str) -> String {
        execute(root, Operation::Restore { path }, false)
            .unwrap()
            .destination
    }

    fn text(root: &Path, path: &str) -> String {
        fs::read_to_string(root.join(path)).unwrap()
    }

    #[test]
    fn an_archived_folder_returns_under_its_own_name() {
        let (_vault, root) = archived_twice();
        assert_eq!(restored_to(&root, "Folder 2"), "Folder");
        assert_eq!(text(&root, "Folder/sub/n.md"), "second");
        assert!(root.join("Folder/Empty").is_dir());
        // The name is now taken by a real folder: nothing is merged into it.
        assert_eq!(restored_to(&root, "Folder"), "Folder 2");
        assert_eq!(text(&root, "Folder/sub/n.md"), "second");
        assert_eq!(text(&root, "Folder 2/sub/n.md"), "first");
    }

    #[test]
    fn single_files_of_an_archived_folder_return_to_its_own_name() {
        let (_vault, root) = archived_twice();
        assert_eq!(restored_to(&root, "Folder 2/sub/n.md"), "Folder/sub/n.md");
        assert!(root.join("Folder/Empty").is_dir());
        assert!(!root.join("Folder 2").exists());
        assert!(!root.join(".amby/archive/Folder 2").exists());
    }

    #[test]
    fn a_taken_place_counts_as_taken_even_when_empty_or_hidden() {
        for inside in [None, Some(".hidden"), Some("unknown.xyz")] {
            let (_vault, root) = archived_twice();
            fs::create_dir(root.join("Folder")).unwrap();
            if let Some(name) = inside {
                fs::write(root.join("Folder").join(name), "keep").unwrap();
            }
            assert_eq!(restored_to(&root, "Folder 2"), "Folder 2", "{inside:?}");
            let left = fs::read_dir(root.join("Folder")).unwrap().count();
            assert_eq!(left, usize::from(inside.is_some()), "{inside:?}");
        }
    }

    #[test]
    fn a_folder_of_mixed_origins_stays_under_its_archive_name() {
        let (_vault, root) = archived_twice();
        fs::create_dir_all(root.join("Folder 2")).unwrap();
        fs::write(root.join("Folder 2/own.md"), "own").unwrap();
        execute(
            &root,
            Operation::Archive {
                path: "Folder 2/own.md",
            },
            false,
        )
        .unwrap();
        fs::remove_dir(root.join("Folder 2")).unwrap();
        assert_eq!(restored_to(&root, "Folder 2"), "Folder 2");
        assert_eq!(text(&root, "Folder 2/own.md"), "own");
    }

    #[test]
    fn a_folder_comes_back_beside_one_whose_name_differs_only_in_case() {
        let (_vault, root) = archived_twice();
        fs::create_dir_all(root.join("folder")).unwrap();
        fs::write(root.join("folder/own.md"), "own").unwrap();
        let destination = restored_to(&root, "Folder 2");
        assert_eq!(text(&root, &format!("{destination}/sub/n.md")), "second");
        assert_eq!(text(&root, "folder/own.md"), "own");
        assert_eq!(fs::read_dir(root.join("folder")).unwrap().count(), 1);
    }

    #[test]
    fn an_item_comes_back_when_a_file_took_the_name_of_its_folder() {
        for path in ["Folder 2", "Folder 2/sub/n.md"] {
            let (_vault, root) = archived_twice();
            fs::write(root.join("Folder"), "a file").unwrap();
            restored_to(&root, path);
            assert_eq!(text(&root, "Folder 2/sub/n.md"), "second");
            assert_eq!(text(&root, "Folder"), "a file");
        }
    }
}
