//! Checked publication that preserves displaced bytes where two directory entries can be
//! exchanged in one step: `renamex_np(RENAME_SWAP)` on macOS, `renameat2(RENAME_EXCHANGE)`
//! on Linux and Android. macOS exFAT/FAT32 keeps its held-descriptor fallback.
use super::*;

fn swap_flag_is_unsupported(error: &std::io::Error) -> bool {
    // On macOS ENOTSUP and EOPNOTSUPP are distinct errno values; on Linux they alias.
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
    #[cfg(target_os = "macos")]
    return renamex_np_os(from, to, libc::RENAME_SWAP);
    #[cfg(any(target_os = "linux", target_os = "android"))]
    renameat2_exchange_os(from, to)
}

fn rename_rollback_swap_os(from: &Path, to: &Path) -> std::io::Result<()> {
    #[cfg(test)]
    if let Some(code) = FORCE_ROLLBACK_SWAP_ERROR.with(|slot| slot.get()) {
        return Err(std::io::Error::from_raw_os_error(code));
    }
    #[cfg(target_os = "macos")]
    return renamex_np_os(from, to, libc::RENAME_SWAP);
    #[cfg(any(target_os = "linux", target_os = "android"))]
    renameat2_exchange_os(from, to)
}

#[cfg(target_os = "macos")]
/// Whether `path` sits on a macOS filesystem known to refuse `RENAME_SWAP`
/// (`exfat` and `msdos`), so we skip the wasted syscall.
pub(crate) fn path_lacks_exchange(path: &Path) -> bool {
    #[cfg(test)]
    if FORCE_NO_EXCHANGE.with(std::cell::Cell::get) {
        return true;
    }
    let Ok(name) = c_path(path) else {
        return false;
    };
    let mut info = std::mem::MaybeUninit::<libc::statfs>::uninit();
    // SAFETY: `name` is NUL-terminated and `statfs` initializes `info` on success.
    if unsafe { libc::statfs(name.as_ptr(), info.as_mut_ptr()) } != 0 {
        return false;
    }
    // SAFETY: the successful `statfs` call initialized `info`.
    let kind = unsafe { info.assume_init() }.f_fstypename;
    let len = kind.iter().position(|&c| c == 0).unwrap_or(kind.len());
    matches!(
        &kind[..len],
        name if name.iter().map(|&c| c as u8).eq(*b"exfat")
            || name.iter().map(|&c| c as u8).eq(*b"msdos")
    )
}

#[cfg(target_os = "macos")]
fn rename_rollback_plain_os(from: &Path, to: &Path) -> std::io::Result<()> {
    #[cfg(test)]
    if let Some(code) = FORCE_ROLLBACK_SWAP_ERROR.with(|slot| slot.get()) {
        return Err(std::io::Error::from_raw_os_error(code));
    }
    atomic_rename_with_retry(from, to)
}

enum Displaced {
    MatchesExpected,
    Differs(Option<Vec<u8>>),
    NotRegularFile,
    Unreadable(std::io::Error),
}

fn open_regular_nofollow(path: &Path) -> Result<fs::File, Displaced> {
    use std::os::unix::fs::OpenOptionsExt;

    let file = match fs::OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(path)
    {
        Ok(file) => file,
        Err(error) if error.raw_os_error() == Some(libc::ELOOP) => {
            return Err(Displaced::NotRegularFile);
        }
        Err(error) => return Err(Displaced::Unreadable(error)),
    };
    let metadata = match file.metadata() {
        Ok(metadata) => metadata,
        Err(error) => return Err(Displaced::Unreadable(error)),
    };
    if !metadata.is_file() {
        return Err(Displaced::NotRegularFile);
    }
    Ok(file)
}

/// Inspect an already-open regular file from offset 0. Only allocates when the
/// file differs and `read_on_mismatch` is requested.
fn inspect_file(
    file: &mut fs::File,
    expected: &[u8],
    read_on_mismatch: bool,
    staged: Option<&fs::Metadata>,
) -> Displaced {
    use std::io::{Seek, SeekFrom};
    use std::os::unix::fs::MetadataExt;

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
        return read_all(file);
    }

    if let Err(error) = file.seek(SeekFrom::Start(0)) {
        return Displaced::Unreadable(error);
    }

    let mut buffer = [0u8; 64 * 1024];
    let mut offset = 0usize;
    loop {
        let read = match file.read(&mut buffer) {
            Ok(0) => {
                return if offset == expected.len() {
                    Displaced::MatchesExpected
                } else {
                    read_all(file)
                };
            }
            Ok(n) => n,
            Err(error) if error.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(error) => return Displaced::Unreadable(error),
        };
        let remaining = expected.len().saturating_sub(offset);
        if read > remaining || buffer[..read] != expected[offset..offset + read] {
            return read_all(file);
        }
        offset += read;
    }
}

/// Inspect a regular file without following symlinks or blocking on special files.
/// Only allocates when the file differs and `read_on_mismatch` is requested.
fn inspect_displaced(
    path: &Path,
    expected: &[u8],
    read_on_mismatch: bool,
    staged: Option<&fs::Metadata>,
) -> Displaced {
    let mut file = match open_regular_nofollow(path) {
        Ok(file) => file,
        Err(other) => return other,
    };
    inspect_file(&mut file, expected, read_on_mismatch, staged)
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

#[cfg(target_os = "macos")]
fn write_displaced_sibling(path: &Path, bytes: &[u8]) -> Result<std::path::PathBuf, FileError> {
    let parent = path.parent().ok_or_else(|| {
        FileError::failed(format!("Path has no parent: {}", path.to_string_lossy()))
    })?;
    let name = path.file_name().unwrap_or_default().to_string_lossy();
    let sibling = temp_sibling(parent, &name);
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&sibling)?;
    let write_res = (|| -> Result<(), FileError> {
        file.write_all(bytes)?;
        file.sync_all()?;
        drop(file);
        copy_existing_permissions(path, &sibling);
        sync_parent_directory(parent)?;
        Ok(())
    })();
    if let Err(error) = write_res {
        let _ = fs::remove_file(&sibling);
        return Err(error);
    }
    Ok(sibling)
}

fn keep_displaced_history(vault: Option<&Path>, path: &Path, bytes: &[u8]) -> Result<(), String> {
    let Some(vault) = vault else {
        return Ok(());
    };
    if !is_visible_markdown(vault, path) {
        return Ok(());
    }
    crate::history::keep_displaced(vault, path, bytes).map_err(|error| error.to_string())
}

#[cfg(target_os = "macos")]
fn sync_parent_best_effort(path: &Path) {
    if let Some(parent) = path.parent() {
        let _ = sync_parent_directory(parent);
    }
}

#[cfg(target_os = "macos")]
/// A program that empties a file and then writes it is caught in the middle. Its descriptor now
/// points at the replaced file, so nothing it writes later reaches the path: wait until the text
/// stops changing. Every text seen is durable in a sibling before the wait goes on.
fn settle_displaced(
    held: &mut fs::File,
    path: &Path,
    mut sibling: std::path::PathBuf,
    mut bytes: Vec<u8>,
) -> (std::path::PathBuf, Vec<u8>) {
    const STEP: std::time::Duration = std::time::Duration::from_millis(10);
    const QUIET_STEPS: u32 = 5;
    const MAX_STEPS: u32 = 50;
    let mut quiet = 0;
    for _ in 0..MAX_STEPS {
        std::thread::sleep(STEP);
        match inspect_file(held, &bytes, true, None) {
            Displaced::MatchesExpected => quiet += 1,
            Displaced::Differs(Some(newer)) => match write_displaced_sibling(path, &newer) {
                Ok(newer_sibling) => {
                    remove_verified_temp(&sibling);
                    (sibling, bytes, quiet) = (newer_sibling, newer, 0);
                }
                // The reread before closing reports it.
                Err(_) => break,
            },
            _ => break,
        }
        if quiet == QUIET_STEPS {
            break;
        }
    }
    (sibling, bytes)
}

#[cfg(target_os = "macos")]
/// Fallback for macOS filesystems without `RENAME_SWAP` (exFAT/FAT32):
/// never moves the live file away. Holds an open descriptor on the live inode
/// across a plain rename-over, reads it afterwards (and rereads once before
/// closing) so displaced or in-place writes are captured, made durable in a
/// sibling staging file, recorded in history when visible Markdown, and put
/// back only while `path` still holds our staged inode and bytes.
#[allow(clippy::too_many_arguments)]
fn replace_via_held_fd(
    vault: Option<&Path>,
    tmp: &Path,
    path: &Path,
    expected: &[u8],
    content: &[u8],
    staged: &fs::Metadata,
    want_history: bool,
    changed: &mut bool,
    keep_tmp: &mut bool,
) -> Result<(), FileError> {
    #[cfg(test)]
    run_hook(&BEFORE_PLAIN_OPEN, path);

    let mut held = match open_regular_nofollow(path) {
        Ok(file) => file,
        Err(Displaced::NotRegularFile) => {
            *changed = true;
            return Err(changed_error());
        }
        Err(Displaced::Unreadable(error)) if error.kind() == std::io::ErrorKind::NotFound => {
            *changed = true;
            return Err(changed_error());
        }
        Err(Displaced::Unreadable(error)) => return Err(error.into()),
        Err(Displaced::MatchesExpected | Displaced::Differs(_)) => unreachable!(),
    };

    #[cfg(test)]
    run_hook(&BEFORE_PLAIN_RENAME, path);

    atomic_rename_with_retry(tmp, path)?;
    // `tmp` is now moved onto `path`; do not unlink the temp path on error.
    *keep_tmp = true;

    #[cfg(test)]
    run_hook(&AFTER_PLAIN_RENAME, path);

    let displaced_bytes = match inspect_file(&mut held, expected, true, None) {
        Displaced::MatchesExpected => {
            #[cfg(test)]
            run_hook(&BEFORE_HELD_CLOSE, path);
            // Step 5: reread the held descriptor once more before closing to
            // catch a slightly later in-place write on the displaced inode.
            match inspect_file(&mut held, expected, true, None) {
                Displaced::MatchesExpected => return Ok(()),
                Displaced::Differs(Some(bytes)) => bytes,
                Displaced::Differs(None) => {
                    return Err(FileError::failed(
                        "Could not read displaced file bytes after replacement",
                    ));
                }
                Displaced::NotRegularFile => {
                    return Err(FileError::failed(
                        "Could not verify displaced file before closing",
                    ));
                }
                Displaced::Unreadable(error) => {
                    return Err(FileError::failed(format!(
                        "Could not verify displaced file before closing ({error})"
                    )));
                }
            }
        }
        Displaced::Differs(Some(bytes)) => bytes,
        Displaced::Differs(None) => {
            return Err(FileError::failed(
                "Could not read displaced file bytes after replacement",
            ));
        }
        Displaced::NotRegularFile => {
            return Err(FileError::failed(
                "Could not verify displaced file after replacement",
            ));
        }
        Displaced::Unreadable(error) => {
            return Err(FileError::failed(format!(
                "Could not verify displaced file after replacement ({error})"
            )));
        }
    };

    // Step 4a: persist displaced bytes in a sibling staging file before any
    // rollback attempt or cleanup.
    let displaced_tmp = match write_displaced_sibling(path, &displaced_bytes) {
        Ok(sibling) => sibling,
        Err(error) => {
            if want_history {
                if let Err(history_error) = keep_displaced_history(vault, path, &displaced_bytes) {
                    tracing::warn!(
                        event = "atomic_swap_history_failed",
                        path = %path.display(),
                        error = %history_error
                    );
                }
            }
            return Err(FileError::failed(format!(
                "Could not preserve displaced file in staging ({error})"
            )));
        }
    };

    let (displaced_tmp, displaced_bytes) =
        settle_displaced(&mut held, path, displaced_tmp, displaced_bytes);

    // Step 4b: keep displaced visible Markdown in history even when history is off.
    let in_history = want_history
        && match keep_displaced_history(vault, path, &displaced_bytes) {
            Ok(()) => true,
            Err(error) => {
                tracing::warn!(
                    event = "atomic_swap_history_failed",
                    path = %path.display(),
                    %error
                );
                false
            }
        };

    // Helper for step 5 reread on the conflict path: if an external writer with
    // an open descriptor modified `held` after step 3, save those newer bytes
    // durably so they are never discarded.
    let capture_late_held = |held: &mut fs::File| -> Option<std::path::PathBuf> {
        #[cfg(test)]
        run_hook(&BEFORE_HELD_CLOSE, path);
        let late = match inspect_file(held, &displaced_bytes, true, None) {
            Displaced::Differs(Some(bytes)) => bytes,
            _ => return None,
        };
        let late_tmp = match write_displaced_sibling(path, &late) {
            Ok(sibling) => sibling,
            Err(error) => {
                tracing::warn!(
                    event = "atomic_swap_late_displaced_staging_failed",
                    path = %path.display(),
                    %error
                );
                if want_history {
                    if let Err(history_error) = keep_displaced_history(vault, path, &late) {
                        tracing::warn!(
                            event = "atomic_swap_history_failed",
                            path = %path.display(),
                            error = %history_error
                        );
                    }
                }
                return None;
            }
        };
        if want_history {
            if let Err(error) = keep_displaced_history(vault, path, &late) {
                tracing::warn!(
                    event = "atomic_swap_history_failed",
                    path = %path.display(),
                    %error
                );
            }
        }
        Some(late_tmp)
    };

    #[cfg(test)]
    run_hook(&BEFORE_PLAIN_ROLLBACK, path);

    // Step 4c: put `displaced_tmp` back only if `path` still holds our staged
    // inode and exact bytes.
    let live_held = open_regular_nofollow(path).ok().and_then(|mut file| {
        matches!(
            inspect_file(&mut file, content, false, Some(staged)),
            Displaced::MatchesExpected
        )
        .then_some(file)
    });
    let Some(mut live_held) = live_held else {
        // The path already holds a newer outside save, so our text is not there either. With the
        // displaced text in history this is an ordinary conflict.
        let late = capture_late_held(&mut held);
        if in_history && late.is_none() {
            remove_verified_temp(&displaced_tmp);
            sync_parent_best_effort(path);
            *changed = true;
            return Err(changed_error());
        }
        sync_parent_best_effort(path);
        return Err(FileError::failed(format!(
            "File changed during replacement rollback; displaced bytes preserved at {}",
            displaced_tmp.display()
        )));
    };

    if let Err(rollback_error) = rename_rollback_plain_os(&displaced_tmp, path) {
        let _ = capture_late_held(&mut held);
        sync_parent_best_effort(path);
        return Err(FileError::failed(format!(
            "Failed to roll back concurrent file change ({rollback_error}); displaced entry preserved at {}",
            displaced_tmp.display()
        )));
    }

    // Check what our put-back displaced on `live_held` (catches a third writer
    // that landed between the check and the put-back rename).
    match inspect_file(&mut live_held, content, true, Some(staged)) {
        Displaced::MatchesExpected => {
            if let Some(late_tmp) = capture_late_held(&mut held) {
                sync_parent_best_effort(path);
                return Err(FileError::failed(format!(
                    "File changed during replacement rollback; displaced bytes preserved at {}",
                    late_tmp.display()
                )));
            }
            if let Some(parent) = path.parent() {
                sync_parent_directory(parent)?;
            }
            *changed = true;
            Err(changed_error())
        }
        Displaced::Differs(Some(second_bytes)) => {
            let _ = capture_late_held(&mut held);
            let second_tmp = match write_displaced_sibling(path, &second_bytes) {
                Ok(sibling) => sibling,
                Err(error) => {
                    if want_history {
                        if let Err(history_error) =
                            keep_displaced_history(vault, path, &second_bytes)
                        {
                            tracing::warn!(
                                event = "atomic_swap_history_failed",
                                path = %path.display(),
                                error = %history_error
                            );
                        }
                    }
                    sync_parent_best_effort(path);
                    return Err(FileError::failed(format!(
                        "File changed during replacement rollback; could not stage displaced bytes ({error})"
                    )));
                }
            };
            if want_history {
                match keep_displaced_history(vault, path, &second_bytes) {
                    Ok(())
                        if matches!(
                            inspect_displaced(&second_tmp, &second_bytes, false, None),
                            Displaced::MatchesExpected
                        ) =>
                    {
                        remove_verified_temp(&second_tmp);
                        sync_parent_best_effort(path);
                        return Err(FileError::failed(format!(
                            "File changed during replacement rollback; displaced version kept in history for {}",
                            path.display()
                        )));
                    }
                    Ok(()) => {}
                    Err(history_error) => {
                        sync_parent_best_effort(path);
                        return Err(FileError::failed(format!(
                            "File changed during replacement rollback; history failed ({history_error}); displaced bytes preserved at {}",
                            second_tmp.display()
                        )));
                    }
                }
            }
            sync_parent_best_effort(path);
            Err(FileError::failed(format!(
                "File changed during replacement rollback; displaced bytes preserved at {}",
                second_tmp.display()
            )))
        }
        Displaced::Differs(None) | Displaced::NotRegularFile => {
            let _ = capture_late_held(&mut held);
            sync_parent_best_effort(path);
            Err(FileError::failed(
                "Could not verify displaced bytes after replacement rollback",
            ))
        }
        Displaced::Unreadable(error) => {
            let _ = capture_late_held(&mut held);
            sync_parent_best_effort(path);
            Err(FileError::failed(format!(
                "Could not verify displaced bytes after replacement rollback ({error})"
            )))
        }
    }
}

/// Replace `path` by an atomic exchange, so an external write that lands between the check
/// and the rename is never unlinked silently. If the displaced entry does not match
/// `expected`, swap it back immediately; preserve `tmp` on any rollback failure, double
/// race, non-regular entry, or failed history write so unknown bytes are never deleted.
/// macOS filesystems without exchange (exFAT/FAT32) use the held-descriptor fallback;
/// other volumes without it keep the comparison followed by a plain rename.
pub(super) fn replace_expected_unix(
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

    #[cfg(target_os = "macos")]
    if path_lacks_exchange(path) {
        return replace_via_held_fd(
            vault,
            tmp,
            path,
            expected,
            content,
            &staged,
            want_history,
            changed,
            keep_tmp,
        );
    }

    #[cfg(test)]
    run_before_swap_hook(path);

    match rename_swap_os(tmp, path) {
        Ok(()) => {
            // Once swapped, `tmp` holds the previous directory entry; never unlink it
            // unless we prove it contains expected/our own bytes or a verified history copy.
            *keep_tmp = true;
        }
        Err(error) if swap_flag_is_unsupported(&error) => {
            // Another volume, usually a network one (also Linux exFAT/FAT, Android below 30):
            // it may refuse reads of a replaced file, which would report a good save as failed.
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
                // The first save is back in place, but a program that read ours in between may
                // save over it, so it gets a copy in history too.
                if let (Some(vault), Some(bytes)) = (vault, &displaced_bytes) {
                    if let Err(error) = keep_displaced_history(Some(vault), path, bytes) {
                        tracing::warn!(
                            event = "atomic_swap_history_failed",
                            path = %path.display(),
                            %error
                        );
                    }
                }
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
