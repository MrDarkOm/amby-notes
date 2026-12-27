//! Checked publication on macOS filesystems that can exchange two directory entries.
use super::*;

fn swap_flag_is_unsupported(error: &std::io::Error) -> bool {
    // On macOS ENOTSUP and EOPNOTSUPP are distinct errno values.
    matches!(
        error.raw_os_error(),
        Some(code)
            if code == libc::ENOSYS
                || code == libc::EINVAL
                || code == libc::ENOTSUP
                || code == libc::EOPNOTSUPP
    )
}

fn rename_swap_os(from: &Path, to: &Path) -> std::io::Result<()> {
    #[cfg(test)]
    if let Some(code) = FORCE_SWAP_UNSUPPORTED.with(|slot| slot.get()) {
        return Err(std::io::Error::from_raw_os_error(code));
    }
    renamex_np_os(from, to, libc::RENAME_SWAP)
}

fn rename_rollback_swap_os(from: &Path, to: &Path) -> std::io::Result<()> {
    #[cfg(test)]
    if let Some(code) = FORCE_ROLLBACK_SWAP_ERROR.with(|slot| slot.get()) {
        return Err(std::io::Error::from_raw_os_error(code));
    }
    renamex_np_os(from, to, libc::RENAME_SWAP)
}

enum Displaced {
    MatchesExpected,
    Differs(Option<Vec<u8>>),
    NotRegularFile,
    Unreadable(std::io::Error),
}

/// Inspect a regular file without following symlinks or blocking on special files.
/// Only allocates when the file differs and `read_on_mismatch` is requested.
fn inspect_displaced(
    path: &Path,
    expected: &[u8],
    read_on_mismatch: bool,
    staged: Option<&fs::Metadata>,
) -> Displaced {
    use std::io::{Seek, SeekFrom};
    use std::os::unix::fs::MetadataExt;
    use std::os::unix::fs::OpenOptionsExt;

    let mut file = match fs::OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(path)
    {
        Ok(file) => file,
        Err(error) if error.raw_os_error() == Some(libc::ELOOP) => {
            return Displaced::NotRegularFile;
        }
        Err(error) => return Displaced::Unreadable(error),
    };
    let metadata = match file.metadata() {
        Ok(metadata) => metadata,
        Err(error) => return Displaced::Unreadable(error),
    };
    if !metadata.is_file() {
        return Displaced::NotRegularFile;
    }

    let read_all = |file: &mut fs::File| -> Displaced {
        if !read_on_mismatch {
            return Displaced::Differs(None);
        }
        if let Err(error) = file.seek(SeekFrom::Start(0)) {
            return Displaced::Unreadable(error);
        }
        let mut bytes = Vec::new();
        match file.read_to_end(&mut bytes) {
            Ok(_) => Displaced::Differs(Some(bytes)),
            Err(error) => Displaced::Unreadable(error),
        }
    };

    // A second rename can publish the same bytes as our pending edit.
    // After rollback only the staged inode can be discarded as our own.
    if staged.is_some_and(|ours| ours.dev() != metadata.dev() || ours.ino() != metadata.ino())
        || metadata.len() != expected.len() as u64
    {
        return read_all(&mut file);
    }

    let mut buffer = [0u8; 64 * 1024];
    let mut offset = 0usize;
    loop {
        let read = match file.read(&mut buffer) {
            Ok(0) => {
                return if offset == expected.len() {
                    Displaced::MatchesExpected
                } else {
                    read_all(&mut file)
                };
            }
            Ok(n) => n,
            Err(error) if error.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(error) => return Displaced::Unreadable(error),
        };
        let remaining = expected.len().saturating_sub(offset);
        if read > remaining || buffer[..read] != expected[offset..offset + read] {
            return read_all(&mut file);
        }
        offset += read;
    }
}

fn sync_file_if_regular(path: &Path) {
    use std::os::unix::fs::OpenOptionsExt;
    // Best-effort durability when returning an error while keeping `tmp` on disk.
    let Ok(file) = fs::OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(path)
    else {
        return;
    };
    if file.metadata().is_ok_and(|meta| meta.is_file()) {
        let _ = file.sync_all();
    }
}

/// Only vault-visible `.md` regular files (no hidden/service segments, no symlinks)
/// are recorded through `history::keep_displaced`.
fn is_visible_markdown(vault: &Path, path: &Path) -> bool {
    if !path
        .extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| ext.eq_ignore_ascii_case("md"))
    {
        return false;
    }
    let (Ok(vault_real), Some(parent), Some(name)) =
        (vault.canonicalize(), path.parent(), path.file_name())
    else {
        return false;
    };
    let Ok(parent_real) = parent.canonicalize() else {
        return false;
    };
    let canonical_path = parent_real.join(name);
    if !fs::symlink_metadata(&canonical_path).is_ok_and(|meta| meta.is_file()) {
        return false;
    }
    let Ok(relative) = canonical_path.strip_prefix(&vault_real) else {
        return false;
    };
    let mut saw_component = false;
    for component in relative.components() {
        match component {
            std::path::Component::Normal(part) => {
                saw_component = true;
                let part = part.to_string_lossy();
                if part.starts_with('.')
                    || crate::vault::scan::is_service_directory(&part.to_ascii_lowercase())
                {
                    return false;
                }
            }
            _ => return false,
        }
    }
    saw_component
}

fn remove_verified_temp(tmp: &Path) {
    if let Err(error) = fs::remove_file(tmp) {
        tracing::warn!(
            event = "atomic_swap_temp_cleanup_failed",
            path = %tmp.display(),
            %error
        );
    }
}

fn changed_error() -> FileError {
    FileError::failed(ReplaceError::Changed.to_string())
}

fn replace_checked_plain(
    tmp: &Path,
    path: &Path,
    expected: &[u8],
    changed: &mut bool,
) -> Result<(), FileError> {
    if fs::read(path).is_ok_and(|current| current == expected) {
        return atomic_rename_with_retry(tmp, path).map_err(Into::into);
    }
    *changed = true;
    Err(changed_error())
}

/// On macOS, replace `path` using `renamex_np(RENAME_SWAP)` so an external write
/// that lands between the check and the rename is never unlinked silently. If the
/// displaced entry does not match `expected`, swap it back immediately; preserve
/// `tmp` on any rollback failure, double race, non-regular entry, or failed
/// history write so unknown bytes are never deleted.
pub(super) fn replace_expected_macos(
    vault: Option<&Path>,
    tmp: &Path,
    path: &Path,
    expected: &[u8],
    content: &[u8],
    changed: &mut bool,
    keep_tmp: &mut bool,
) -> Result<(), FileError> {
    match fs::symlink_metadata(path) {
        Ok(meta) if meta.file_type().is_symlink() => {
            return replace_checked_plain(tmp, path, expected, changed);
        }
        Ok(meta) if !meta.is_file() => {
            *changed = true;
            return Err(changed_error());
        }
        Ok(_) => {}
        Err(_) => {
            *changed = true;
            return Err(changed_error());
        }
    }

    if !matches!(
        inspect_displaced(path, expected, false, None),
        Displaced::MatchesExpected
    ) {
        *changed = true;
        return Err(changed_error());
    }

    let staged = fs::symlink_metadata(tmp)?;
    let want_history = vault.is_some_and(|vault| is_visible_markdown(vault, path));
    #[cfg(test)]
    run_before_swap_hook(path);

    match rename_swap_os(tmp, path) {
        Ok(()) => {
            // Once swapped, `tmp` holds the previous directory entry; never unlink it
            // unless we prove it contains expected/our own bytes or a verified history copy.
            *keep_tmp = true;
        }
        Err(error) if swap_flag_is_unsupported(&error) => {
            return replace_checked_plain(tmp, path, expected, changed);
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            *changed = true;
            return Err(changed_error());
        }
        Err(error) => return Err(error.into()),
    }

    let displaced_bytes = match inspect_displaced(tmp, expected, want_history, None) {
        Displaced::MatchesExpected => {
            remove_verified_temp(tmp);
            return Ok(());
        }
        Displaced::Differs(bytes) => bytes,
        Displaced::NotRegularFile => None,
        Displaced::Unreadable(error) => {
            tracing::warn!(
                event = "atomic_swap_displaced_unreadable",
                path = %tmp.display(),
                %error
            );
            None
        }
    };

    #[cfg(test)]
    run_before_rollback_swap_hook(path);

    match rename_rollback_swap_os(tmp, path) {
        Ok(()) => match inspect_displaced(tmp, content, want_history, Some(&staged)) {
            Displaced::MatchesExpected => {
                remove_verified_temp(tmp);
                if let (Some(vault), Some(bytes)) = (vault, displaced_bytes) {
                    if is_visible_markdown(vault, path) {
                        if let Err(error) = crate::history::keep_displaced(vault, path, &bytes) {
                            tracing::warn!(
                                event = "atomic_swap_history_failed",
                                path = %path.display(),
                                %error
                            );
                        }
                    }
                }
                if let Some(parent) = path.parent() {
                    sync_parent_directory(parent)?;
                }
                *changed = true;
                Err(changed_error())
            }
            Displaced::Differs(second_bytes) => {
                if let (Some(vault), Some(bytes)) = (vault, second_bytes) {
                    if is_visible_markdown(vault, path) {
                        match crate::history::keep_displaced(vault, path, &bytes) {
                            Ok(())
                                if matches!(
                                    inspect_displaced(tmp, &bytes, false, None),
                                    Displaced::MatchesExpected
                                ) =>
                            {
                                remove_verified_temp(tmp);
                                if let Some(parent) = path.parent() {
                                    let _ = sync_parent_directory(parent);
                                }
                                return Err(FileError::failed(format!(
                                    "File changed during replacement rollback; displaced version kept in history for {}",
                                    path.display()
                                )));
                            }
                            Ok(()) => {}
                            Err(history_error) => {
                                sync_file_if_regular(tmp);
                                if let Some(parent) = path.parent() {
                                    let _ = sync_parent_directory(parent);
                                }
                                return Err(FileError::failed(format!(
                                    "File changed during replacement rollback; history failed ({history_error}); displaced bytes preserved at {}",
                                    tmp.display()
                                )));
                            }
                        }
                    }
                }
                sync_file_if_regular(tmp);
                if let Some(parent) = path.parent() {
                    let _ = sync_parent_directory(parent);
                }
                Err(FileError::failed(format!(
                    "File changed during replacement rollback; displaced bytes preserved at {}",
                    tmp.display()
                )))
            }
            Displaced::NotRegularFile => {
                if let Some(parent) = path.parent() {
                    let _ = sync_parent_directory(parent);
                }
                Err(FileError::failed(format!(
                    "Could not verify rollback temp file; preserved at {}",
                    tmp.display()
                )))
            }
            Displaced::Unreadable(error) => {
                if let Some(parent) = path.parent() {
                    let _ = sync_parent_directory(parent);
                }
                Err(FileError::failed(format!(
                    "Could not verify rollback temp file ({error}); preserved at {}",
                    tmp.display()
                )))
            }
        },
        Err(rollback_error) => {
            if let (Some(vault), Some(bytes)) = (vault, displaced_bytes) {
                if is_visible_markdown(vault, path) {
                    if let Err(error) = crate::history::keep_displaced(vault, path, &bytes) {
                        tracing::warn!(
                            event = "atomic_swap_history_failed",
                            path = %path.display(),
                            %error
                        );
                    }
                }
            }
            sync_file_if_regular(tmp);
            if let Some(parent) = path.parent() {
                let _ = sync_parent_directory(parent);
            }
            Err(FileError::failed(format!(
                "Failed to roll back concurrent file change ({rollback_error}); displaced entry preserved at {}",
                tmp.display()
            )))
        }
    }
}
