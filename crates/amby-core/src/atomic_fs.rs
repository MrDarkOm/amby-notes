//! Atomic file publication: temp sibling + fsync + rename, no-replace creation
//! (exclusive rename or hard link, with a `create_new` copy fallback), rename retry on Windows sharing
//! violations, and the test-only fault injection that makes every boundary
//! observable. Text conventions (BOM, line endings) stay in `frontmatter.rs`.

use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use sha2::{Digest, Sha256};

use crate::file_error::FileError;

pub(crate) const PUBLICATION_RECORD_SUFFIX: &str = ".pub";
pub(crate) const MAX_PUBLICATION_RECORD_BYTES: u64 = 8 * 1024;

/// Recoverable publication record written beside a staging file and target before the
/// `create_new` copy fallback reserves the destination.
#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CreatePublicationRecord {
    pub version: u32,
    pub target: String,
    pub staging: String,
    pub size: u64,
    pub sha256: String,
}

pub(crate) fn publication_record_path(staging: &Path) -> PathBuf {
    let mut name = staging.file_name().unwrap_or_default().to_os_string();
    name.push(PUBLICATION_RECORD_SUFFIX);
    match staging.parent() {
        Some(parent) => parent.join(name),
        None => PathBuf::from(name),
    }
}

pub(crate) fn is_publication_record_name(name: &str) -> bool {
    name.strip_suffix(PUBLICATION_RECORD_SUFFIX)
        .is_some_and(crate::staging_recovery::is_staging_name)
}

pub(crate) fn flock_unsupported(error: &std::io::Error) -> bool {
    #[cfg(unix)]
    let unsupported_errno = matches!(
        error.raw_os_error(),
        Some(code) if code == libc::ENOSYS || code == libc::ENOTSUP || code == libc::EOPNOTSUPP
    );
    #[cfg(not(unix))]
    let unsupported_errno = false;
    unsupported_errno || error.kind() == std::io::ErrorKind::Unsupported
}

#[cfg(unix)]
fn open_regular_read_nofollow(path: &Path) -> std::io::Result<fs::File> {
    use std::os::unix::fs::OpenOptionsExt;
    let file = fs::OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(path)?;
    if !file.metadata()?.is_file() {
        return Err(std::io::Error::other("not a regular file"));
    }
    Ok(file)
}

#[cfg(not(unix))]
fn open_regular_read_nofollow(path: &Path) -> std::io::Result<fs::File> {
    if !fs::symlink_metadata(path)?.is_file() {
        return Err(std::io::Error::other("not a regular file"));
    }
    let file = fs::File::open(path)?;
    if !file.metadata()?.is_file() {
        return Err(std::io::Error::other("not a regular file"));
    }
    Ok(file)
}

fn copy_and_hash(
    mut reader: impl Read,
    mut writer: Option<&mut fs::File>,
    _abort_during_copy: bool,
) -> std::io::Result<(u64, String)> {
    let mut hasher = Sha256::new();
    let mut total = 0u64;
    let mut buffer = [0u8; 64 * 1024];
    loop {
        let read = match reader.read(&mut buffer) {
            Ok(0) => break,
            Ok(n) => n,
            Err(error) if error.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(error) => return Err(error),
        };
        if let Some(writer) = writer.as_mut() {
            writer.write_all(&buffer[..read])?;
            #[cfg(test)]
            if _abort_during_copy && total == 0 {
                let _ = writer.flush();
                maybe_abort_fallback(FallbackFault::DuringCopy);
            }
        }
        hasher.update(&buffer[..read]);
        total += read as u64;
    }
    Ok((total, format!("{:x}", hasher.finalize())))
}

/// Returns `true` only when `path` is a regular file (never a symlink) whose exact byte length
/// and SHA-256 match the given values.
pub(crate) fn file_matches_digest(path: &Path, expected_size: u64, expected_sha256: &str) -> bool {
    let Ok(file) = open_regular_read_nofollow(path) else {
        return false;
    };
    if file.metadata().map(|meta| meta.len()).ok() != Some(expected_size) {
        return false;
    }
    matches!(
        copy_and_hash(file, None, false),
        Ok((size, sha256)) if size == expected_size && sha256 == expected_sha256
    )
}

pub(crate) static TEMP_FILE_COUNTER: AtomicU64 = AtomicU64::new(0);

#[cfg(all(test, unix))]
type FallbackPublishHook = Box<dyn FnMut(&Path) -> Result<(), String>>;

#[cfg(test)]
#[cfg_attr(target_os = "android", allow(dead_code))]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum FallbackFault {
    BeforeRecord,
    BeforeReserve,
    AfterReserve,
    DuringCopy,
    AfterSync,
}

#[cfg(test)]
#[cfg_attr(target_os = "android", allow(dead_code))]
type FallbackReserveHook = Box<dyn FnOnce(&Path)>;

#[cfg(test)]
thread_local! {
    static FORCE_HARD_LINK_UNSUPPORTED: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
    static FAIL_NO_REPLACE_FALLBACK_COPY: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
    static CREATE_TARGET_AT_PUBLISH: std::cell::RefCell<Option<Vec<u8>>> = const { std::cell::RefCell::new(None) };
    static FAIL_STAGED_COPY: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
    static CREATE_TARGET_BEFORE_STAGED_RENAME: std::cell::RefCell<Option<Vec<u8>>> = const { std::cell::RefCell::new(None) };
    static FORCE_RENAME_UNSUPPORTED: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
    #[cfg(unix)]
    static BEFORE_FALLBACK_PUBLISH: std::cell::RefCell<Option<FallbackPublishHook>> = const { std::cell::RefCell::new(None) };
    static FORCE_API_LEVEL: std::cell::Cell<Option<u32>> = const { std::cell::Cell::new(None) };
    #[cfg_attr(target_os = "android", allow(dead_code))]
    static FALLBACK_ABORT_AT: std::cell::Cell<Option<FallbackFault>> = const { std::cell::Cell::new(None) };
    #[cfg_attr(target_os = "android", allow(dead_code))]
    static BEFORE_FALLBACK_RESERVE: std::cell::RefCell<Option<FallbackReserveHook>> = const { std::cell::RefCell::new(None) };
    static BEFORE_FALLBACK_WITHDRAW: std::cell::RefCell<Option<FallbackReserveHook>> = const { std::cell::RefCell::new(None) };
}

#[cfg(test)]
#[cfg_attr(target_os = "android", allow(dead_code))]
pub(crate) fn set_fail_fallback_copy(fail: bool) {
    FAIL_NO_REPLACE_FALLBACK_COPY.with(|slot| slot.set(fail));
}

#[cfg(test)]
#[cfg_attr(target_os = "android", allow(dead_code))]
pub(crate) fn set_before_fallback_withdraw(hook: impl FnOnce(&Path) + 'static) {
    BEFORE_FALLBACK_WITHDRAW.with(|slot| *slot.borrow_mut() = Some(Box::new(hook)));
}

#[cfg(test)]
#[cfg_attr(target_os = "android", allow(dead_code))]
pub(crate) fn set_fallback_abort_at(point: Option<FallbackFault>) {
    FALLBACK_ABORT_AT.with(|slot| slot.set(point));
}

#[cfg(test)]
#[cfg_attr(target_os = "android", allow(dead_code))]
pub(crate) fn set_fallback_force_unsupported(forced: bool) {
    FORCE_RENAME_UNSUPPORTED.with(|slot| slot.set(forced));
    FORCE_HARD_LINK_UNSUPPORTED.with(|slot| slot.set(forced));
}

#[cfg(test)]
#[cfg_attr(target_os = "android", allow(dead_code))]
pub(crate) fn set_before_fallback_reserve(hook: impl FnOnce(&Path) + 'static) {
    BEFORE_FALLBACK_RESERVE.with(|slot| *slot.borrow_mut() = Some(Box::new(hook)));
}

#[cfg(test)]
#[cfg_attr(target_os = "android", allow(dead_code))]
fn maybe_abort_fallback(point: FallbackFault) {
    if FALLBACK_ABORT_AT.with(|slot| slot.get()) == Some(point) {
        std::process::abort();
    }
}

/// Flush the containing directory after publishing a rename. On Unix this
/// makes the rename durable across a sudden power loss, rather than merely
/// visible to the running process. Windows does not allow opening directories
/// as files through the standard library, so the renamed file's own sync is
/// still the strongest portable guarantee there.
#[cfg(unix)]
pub fn sync_parent_directory(parent: &Path) -> Result<(), FileError> {
    fs::File::open(parent)
        .and_then(|dir| dir.sync_all())
        .map_err(FileError::from)
}

#[cfg(not(unix))]
pub fn sync_parent_directory(_parent: &Path) -> Result<(), FileError> {
    Ok(())
}

// Test-only fault injection makes every atomic-write boundary observable. It
// is deliberately compiled out of release builds, so no environment variable
// or hidden production switch can interrupt a user save.
#[cfg(test)]
thread_local! {
    static FAIL_ATOMIC_WRITE_STAGE: std::cell::Cell<u64> = const { std::cell::Cell::new(0) };
}

// Test-only operation-level fault: fail the n-th `atomic_write_bytes` call on
// this thread, either before the rename (target untouched) or right after it
// (target published, caller sees an error as after a crash).
#[cfg(any(test, feature = "test-support"))]
thread_local! {
    static FAIL_NTH_ATOMIC_WRITE: std::cell::Cell<(u64, bool)> = const { std::cell::Cell::new((0, false)) };
    static ATOMIC_WRITE_CALLS: std::cell::Cell<u64> = const { std::cell::Cell::new(0) };
    static ABORT_AT_FAULT: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

#[cfg(any(test, feature = "test-support"))]
pub fn inject_nth_atomic_write_failure(nth: u64, after_publish: bool) {
    ATOMIC_WRITE_CALLS.with(|calls| calls.set(0));
    FAIL_NTH_ATOMIC_WRITE.with(|fault| fault.set((nth, after_publish)));
}

/// Like [`inject_nth_atomic_write_failure`] but the process aborts at the
/// fault, with no unwinding and no error return, to model a real crash.
#[cfg(test)]
pub(crate) fn inject_nth_atomic_write_abort(nth: u64, after_publish: bool) {
    ABORT_AT_FAULT.with(|abort| abort.set(true));
    inject_nth_atomic_write_failure(nth, after_publish);
}

#[cfg(any(test, feature = "test-support"))]
pub fn clear_atomic_write_failure() -> u64 {
    FAIL_NTH_ATOMIC_WRITE.with(|fault| fault.set((0, false)));
    ATOMIC_WRITE_CALLS.with(|calls| calls.get())
}

/// Returns `Some(after_publish)` when this call is the one to fail.
#[cfg(any(test, feature = "test-support"))]
fn nth_write_fault() -> Option<bool> {
    let call = ATOMIC_WRITE_CALLS.with(|calls| {
        calls.set(calls.get() + 1);
        calls.get()
    });
    let (nth, after) = FAIL_NTH_ATOMIC_WRITE.with(|fault| fault.get());
    let hit = nth != 0 && call == nth;
    if hit && ABORT_AT_FAULT.with(|abort| abort.get()) && !after {
        // Crash before the rename: the target was never touched.
        std::process::abort();
    }
    hit.then_some(after)
}

#[cfg(not(any(test, feature = "test-support")))]
fn nth_write_fault() -> Option<bool> {
    None
}

#[cfg(any(test, feature = "test-support"))]
type BeforeReplaceHook = (std::path::PathBuf, Box<dyn FnOnce()>);

#[cfg(any(test, feature = "test-support"))]
thread_local! {
    static BEFORE_REPLACE: std::cell::RefCell<Option<BeforeReplaceHook>> = const { std::cell::RefCell::new(None) };
}

/// Runs `hook` once, when the replacement of `path` on this thread is ready and only its last
/// check is left: the instant in which a program that does not know the text lock can save.
#[cfg(any(test, feature = "test-support"))]
pub fn before_replacing(path: &Path, hook: impl FnOnce() + 'static) {
    BEFORE_REPLACE.with(|slot| *slot.borrow_mut() = Some((path.to_path_buf(), Box::new(hook))));
}

/// Like [`before_replacing`], but after the last check, right before the exchange itself.
#[cfg(all(
    test,
    any(target_os = "macos", target_os = "linux", target_os = "android")
))]
pub(crate) fn before_swapping(path: &Path, hook: impl FnOnce() + 'static) {
    BEFORE_SWAP.with(|slot| *slot.borrow_mut() = Some((path.to_path_buf(), Box::new(hook))));
}

#[cfg(all(
    test,
    any(target_os = "macos", target_os = "linux", target_os = "android")
))]
thread_local! {
    static BEFORE_SWAP: std::cell::RefCell<Option<BeforeReplaceHook>> = const { std::cell::RefCell::new(None) };
    static BEFORE_ROLLBACK_SWAP: std::cell::RefCell<Option<BeforeReplaceHook>> = const { std::cell::RefCell::new(None) };
    static FORCE_SWAP_UNSUPPORTED: std::cell::Cell<Option<libc::c_int>> = const { std::cell::Cell::new(None) };
    static FORCE_ROLLBACK_SWAP_ERROR: std::cell::Cell<Option<libc::c_int>> = const { std::cell::Cell::new(None) };
}

#[cfg(all(test, target_os = "macos"))]
thread_local! {
    static BEFORE_PLAIN_OPEN: std::cell::RefCell<Option<BeforeReplaceHook>> = const { std::cell::RefCell::new(None) };
    static BEFORE_PLAIN_RENAME: std::cell::RefCell<Option<BeforeReplaceHook>> = const { std::cell::RefCell::new(None) };
    static AFTER_PLAIN_RENAME: std::cell::RefCell<Option<BeforeReplaceHook>> = const { std::cell::RefCell::new(None) };
    static BEFORE_HELD_CLOSE: std::cell::RefCell<Option<BeforeReplaceHook>> = const { std::cell::RefCell::new(None) };
    static BEFORE_PLAIN_ROLLBACK: std::cell::RefCell<Option<BeforeReplaceHook>> = const { std::cell::RefCell::new(None) };
    static FORCE_NO_EXCHANGE: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

#[cfg(all(
    test,
    any(target_os = "macos", target_os = "linux", target_os = "android")
))]
fn run_before_swap_hook(path: &Path) {
    let hook = BEFORE_SWAP.with(|slot| slot.borrow_mut().take_if(|(target, _)| target == path));
    if let Some((_, hook)) = hook {
        hook();
    }
}

#[cfg(all(
    test,
    any(target_os = "macos", target_os = "linux", target_os = "android")
))]
fn run_before_rollback_swap_hook(path: &Path) {
    let hook =
        BEFORE_ROLLBACK_SWAP.with(|slot| slot.borrow_mut().take_if(|(target, _)| target == path));
    if let Some((_, hook)) = hook {
        hook();
    }
}

#[cfg(all(test, target_os = "macos"))]
fn run_hook(
    slot: &'static std::thread::LocalKey<std::cell::RefCell<Option<BeforeReplaceHook>>>,
    path: &Path,
) {
    let hook = slot.with(|cell| cell.borrow_mut().take_if(|(target, _)| target == path));
    if let Some((_, hook)) = hook {
        hook();
    }
}

#[cfg(any(test, feature = "test-support"))]
fn run_before_replace_hook(path: &Path) {
    let hook = BEFORE_REPLACE.with(|slot| slot.borrow_mut().take_if(|(target, _)| target == path));
    if let Some((_, hook)) = hook {
        hook();
    }
}

#[cfg(test)]
fn fail_if_requested(stage: u64) -> Result<(), FileError> {
    if FAIL_ATOMIC_WRITE_STAGE.with(|requested| requested.get()) == stage {
        return Err(FileError::failed(format!(
            "injected atomic-write failure at stage {stage}"
        )));
    }
    Ok(())
}

#[cfg(not(test))]
fn fail_if_requested(_stage: u64) -> Result<(), FileError> {
    Ok(())
}

/// How many bytes of the target name a temporary sibling keeps. A file name is
/// limited to about 255 bytes by most filesystems, so a temp name that embeds the
/// whole target name (plus the marker, pid and counter) could not be created for a
/// long name. The prefix keeps the `.<name>.amby-tmp-*` shape that the watcher and
/// the sync rules recognise.
const TEMP_NAME_PREFIX_BYTES: usize = 64;

/// A unique temporary sibling for a publication into `parent`.
fn temp_sibling(parent: &Path, name: &str) -> std::path::PathBuf {
    let mut end = name.len().min(TEMP_NAME_PREFIX_BYTES);
    while !name.is_char_boundary(end) {
        end -= 1;
    }
    let suffix = TEMP_FILE_COUNTER.fetch_add(1, Ordering::Relaxed);
    parent.join(format!(
        ".{}.amby-tmp-{}-{suffix}",
        &name[..end],
        std::process::id()
    ))
}

/// Give the replacement the permission bits of the file it replaces, so an atomic
/// save does not widen (or narrow) the access the user set. Extended attributes
/// (Finder tags, quarantine) are not copied: there is no portable std API and the
/// project has no xattr dependency.
fn copy_existing_permissions(target: &Path, temp: &Path) {
    if let Ok(metadata) = fs::metadata(target) {
        let _ = fs::set_permissions(temp, metadata.permissions());
    }
}

#[derive(Debug, PartialEq, Eq)]
pub enum AtomicCreateError {
    AlreadyExists,
    Other(FileError),
}

fn atomic_create_error(error: std::io::Error) -> AtomicCreateError {
    if error.kind() == std::io::ErrorKind::AlreadyExists {
        AtomicCreateError::AlreadyExists
    } else {
        AtomicCreateError::Other(error.into())
    }
}

fn hard_link_is_unsupported(error: &std::io::Error) -> bool {
    if matches!(error.kind(), std::io::ErrorKind::Unsupported) {
        return true;
    }
    // Android can deny hard links even in a writable directory. Only the
    // link error enables this retry. The exclusive create still has to pass
    // normal access checks and must preserve the prepared source for sync.
    #[cfg(target_os = "android")]
    if error.raw_os_error() == Some(libc::EACCES) {
        return true;
    }
    // exFAT/FAT and network filesystems commonly report one of these native
    // errors instead of ErrorKind::Unsupported. The fallback remains safe
    // because it reserves the destination with create_new rather than rename.
    matches!(
        error.raw_os_error(),
        Some(1 | 5 | 17 | 18 | 31 | 45 | 50 | 95)
    )
}

/// Test only: the filesystem refuses hard links, which selects the copying fallback.
#[cfg(any(target_os = "macos", windows))]
fn hard_link_failure_is_forced() -> bool {
    #[cfg(test)]
    return FORCE_HARD_LINK_UNSUPPORTED.with(|forced| forced.get());
    #[cfg(not(test))]
    false
}

fn create_hard_link(source: &Path, target: &Path) -> std::io::Result<()> {
    #[cfg(test)]
    if FORCE_HARD_LINK_UNSUPPORTED.with(|forced| forced.get()) {
        return Err(std::io::Error::from_raw_os_error(95));
    }
    fs::hard_link(source, target)
}

#[cfg_attr(target_os = "android", allow(dead_code))]
fn fallback_copy_temp_new(
    source: &Path,
    target: &Path,
    keep_source: Option<&mut bool>,
) -> Result<(), AtomicCreateError> {
    let parent = target.parent().ok_or_else(|| {
        AtomicCreateError::Other(FileError::failed(format!(
            "Path has no parent: {}",
            target.display()
        )))
    })?;
    let target_name = target
        .file_name()
        .and_then(|name| name.to_str())
        .filter(|name| !name.is_empty())
        .ok_or_else(|| {
            AtomicCreateError::Other(FileError::failed(format!(
                "Target filename is not valid UTF-8: {}",
                target.display()
            )))
        })?;

    // Reuse the caller's complete staging sibling only when it already has a valid staging name
    // and the caller lets us retain it on an unclean failure.
    let source_is_owned_sibling = keep_source.is_some()
        && source.parent() == Some(parent)
        && source
            .file_name()
            .and_then(|name| name.to_str())
            .is_some_and(crate::staging_recovery::is_staging_name);

    let (staging, size, sha256) = if source_is_owned_sibling {
        let reader = open_regular_read_nofollow(source).map_err(atomic_create_error)?;
        let (size, sha256) = copy_and_hash(reader, None, false).map_err(atomic_create_error)?;
        flush_copy(source).map_err(atomic_create_error)?;
        sync_parent_directory(parent).map_err(AtomicCreateError::Other)?;
        (source.to_path_buf(), size, sha256)
    } else {
        let staging = temp_sibling(parent, target_name);
        let mut created = false;
        let staged = (|| -> Result<(u64, String), AtomicCreateError> {
            let reader = open_regular_read_nofollow(source).map_err(atomic_create_error)?;
            let mut staging_file = retry_windows_io(|| {
                fs::OpenOptions::new()
                    .write(true)
                    .create_new(true)
                    .open(&staging)
            })
            .map_err(atomic_create_error)?;
            created = true;
            let digest = copy_and_hash(reader, Some(&mut staging_file), false)
                .map_err(atomic_create_error)?;
            staging_file.sync_all().map_err(atomic_create_error)?;
            drop(staging_file);
            sync_parent_directory(parent).map_err(AtomicCreateError::Other)?;
            Ok(digest)
        })();
        match staged {
            Ok((size, sha256)) => (staging, size, sha256),
            Err(error) => {
                if created {
                    let _ = fs::remove_file(&staging);
                }
                return Err(error);
            }
        }
    };

    let staging_name = match staging.file_name().and_then(|name| name.to_str()) {
        Some(name) => name.to_owned(),
        None => {
            if !source_is_owned_sibling {
                let _ = fs::remove_file(&staging);
            }
            return Err(AtomicCreateError::Other(FileError::failed(format!(
                "Staging filename is not valid UTF-8: {}",
                staging.display()
            ))));
        }
    };

    #[cfg(test)]
    maybe_abort_fallback(FallbackFault::BeforeRecord);

    let record_path = publication_record_path(&staging);
    let mut record_tmp_name = record_path.file_name().unwrap_or_default().to_os_string();
    record_tmp_name.push(".tmp");
    let record_tmp = parent.join(record_tmp_name);
    let record_bytes = serde_json::to_vec(&CreatePublicationRecord {
        version: 1,
        target: target_name.to_owned(),
        staging: staging_name,
        size,
        sha256,
    })
    .map_err(|error| AtomicCreateError::Other(FileError::failed(error.to_string())))?;
    if record_bytes.len() as u64 > MAX_PUBLICATION_RECORD_BYTES {
        if !source_is_owned_sibling {
            let _ = fs::remove_file(&staging);
        }
        return Err(AtomicCreateError::Other(FileError::failed(
            "Create publication record exceeds its size limit",
        )));
    }

    let record_file = {
        let mut tmp_file = match retry_windows_io(|| {
            fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&record_tmp)
        }) {
            Ok(file) => file,
            Err(error) => {
                if !source_is_owned_sibling {
                    let _ = fs::remove_file(&staging);
                }
                return Err(atomic_create_error(error));
            }
        };
        #[cfg(unix)]
        match tmp_file.lock() {
            Ok(()) => {}
            Err(error) if flock_unsupported(&error) => {}
            Err(error) => {
                let _ = fs::remove_file(&record_tmp);
                if !source_is_owned_sibling {
                    let _ = fs::remove_file(&staging);
                }
                return Err(atomic_create_error(error));
            }
        }
        let write_result = (|| -> Result<(), AtomicCreateError> {
            tmp_file
                .write_all(&record_bytes)
                .map_err(atomic_create_error)?;
            tmp_file.sync_all().map_err(atomic_create_error)
        })();
        if let Err(error) = write_result {
            drop(tmp_file);
            let _ = fs::remove_file(&record_tmp);
            if !source_is_owned_sibling {
                let _ = fs::remove_file(&staging);
            }
            return Err(error);
        }
        // On non-Unix (Windows exfat.sys / fastfat.sys), renaming an open file fails with
        // ERROR_SHARING_VIOLATION. Close the temp handle before renaming, then lock the
        // published record before reserving the target.
        #[cfg(not(unix))]
        drop(tmp_file);
        let publish_result = (|| -> Result<(), AtomicCreateError> {
            rename_no_replace(&record_tmp, &record_path).map_err(atomic_create_error)?;
            sync_parent_directory(parent).map_err(AtomicCreateError::Other)
        })();
        if let Err(error) = publish_result {
            #[cfg(unix)]
            drop(tmp_file);
            let _ = fs::remove_file(&record_tmp);
            if !source_is_owned_sibling {
                let _ = fs::remove_file(&staging);
            }
            return Err(error);
        }
        #[cfg(unix)]
        let record_file = tmp_file;
        #[cfg(not(unix))]
        let record_file = match retry_windows_io(|| {
            fs::OpenOptions::new()
                .read(true)
                .write(true)
                .open(&record_path)
        }) {
            Ok(file) => {
                match file.lock() {
                    Ok(()) => {}
                    Err(error) if flock_unsupported(&error) => {}
                    Err(error) => {
                        drop(file);
                        let _ = fs::remove_file(&record_path);
                        if !source_is_owned_sibling {
                            let _ = fs::remove_file(&staging);
                        }
                        return Err(atomic_create_error(error));
                    }
                }
                file
            }
            Err(error) => {
                let _ = fs::remove_file(&record_path);
                if !source_is_owned_sibling {
                    let _ = fs::remove_file(&staging);
                }
                return Err(atomic_create_error(error));
            }
        };
        record_file
    };

    #[cfg(test)]
    maybe_abort_fallback(FallbackFault::BeforeReserve);
    #[cfg(test)]
    if let Some(hook) = BEFORE_FALLBACK_RESERVE.with(|slot| slot.borrow_mut().take()) {
        hook(target);
    }

    let mut created_target = false;
    let copy_result = (|| -> Result<(), AtomicCreateError> {
        let mut writer = retry_windows_io(|| {
            fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(target)
        })
        .map_err(atomic_create_error)?;
        created_target = true;
        #[cfg(test)]
        maybe_abort_fallback(FallbackFault::AfterReserve);
        #[cfg(test)]
        if FAIL_NO_REPLACE_FALLBACK_COPY.with(|fail| fail.get()) {
            return Err(AtomicCreateError::Other(FileError::failed(
                "injected no-replace fallback copy failure",
            )));
        }
        let reader = open_regular_read_nofollow(&staging).map_err(atomic_create_error)?;
        copy_and_hash(reader, Some(&mut writer), true).map_err(atomic_create_error)?;
        writer.sync_all().map_err(atomic_create_error)?;
        drop(writer);
        #[cfg(test)]
        maybe_abort_fallback(FallbackFault::AfterSync);
        Ok(())
    })();

    #[cfg(test)]
    if let Some(hook) = BEFORE_FALLBACK_WITHDRAW.with(|slot| slot.borrow_mut().take()) {
        hook(target);
    }
    let can_cleanup = match (&copy_result, created_target) {
        (Ok(()), _) | (Err(_), false) => true,
        (Err(_), true) => withdraw_partial_target(target, &staging),
    };
    if can_cleanup {
        let staging_gone = match fs::remove_file(&staging) {
            Ok(()) => true,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => true,
            Err(_) => false,
        };
        #[cfg(not(unix))]
        drop(record_file);
        if staging_gone {
            let _ = fs::remove_file(&record_path);
        }
        let _ = sync_parent_directory(parent);
        #[cfg(unix)]
        drop(record_file);
    } else {
        if let Some(keep) = keep_source {
            if source_is_owned_sibling {
                *keep = true;
            }
        }
        drop(record_file);
    }
    copy_result
}

/// Takes away the target a failed fallback copy left half written. Another program may have saved
/// its own file under that name since, so the file is first moved aside and is deleted only when
/// it holds nothing the staging copy does not. Returns whether the staging copy may be removed.
fn withdraw_partial_target(target: &Path, staging: &Path) -> bool {
    let (Some(parent), Some(name)) = (target.parent(), target.file_name()) else {
        return false;
    };
    let aside = temp_sibling(parent, &name.to_string_lossy());
    match rename_no_replace(target, &aside) {
        Ok(()) => {}
        Err(error) => return error.kind() == std::io::ErrorKind::NotFound,
    }
    if is_prefix_of(&aside, staging) {
        return fs::remove_file(&aside).is_ok();
    }
    // Not ours. If its name is taken again, it stays under the staging name and the next
    // recovery pass keeps it for a decision.
    if let Err(error) = rename_no_replace(&aside, target) {
        tracing::warn!("Could not put a concurrently saved file back: {error}");
    }
    true
}

fn is_prefix_of(part: &Path, whole: &Path) -> bool {
    let (Ok(part), Ok(whole)) = (
        open_regular_read_nofollow(part),
        open_regular_read_nofollow(whole),
    ) else {
        return false;
    };
    let mut part = std::io::BufReader::new(part).bytes();
    let mut whole = std::io::BufReader::new(whole).bytes();
    loop {
        match (part.next(), whole.next()) {
            (None, _) => return true,
            (Some(Ok(a)), Some(Ok(b))) if a == b => {}
            _ => return false,
        }
    }
}

/// Whole-or-nothing no-replace publish for filesystems that refuse hard links
/// (Android denies them with EACCES even in app-private storage). The prepared
/// `source` is copied into a NEW unique staging sibling of `target`
/// (`create_new`, never an existing name) and synced; then one exclusive rename
/// (`RENAME_NOREPLACE`) publishes it. A process kill mid-copy leaves only the
/// recognisable `.amby-tmp-*` staging file, never a truncated file at the final
/// name, and a competing target is never replaced. Where the kernel's exclusive
/// rename is unavailable (Android API < 30) the staging file is published with
/// "refuse anything at the target, then plain rename", never a copy under the
/// final name. `source` is left untouched
/// for the sync layer. Callers sync the parent directory afterwards, as for a
/// hard-link publish. Compiled on every unix target so host tests exercise it;
/// only Android selects it in [`publish_prepared_no_replace`].
#[cfg(unix)]
#[cfg_attr(not(any(test, target_os = "android")), allow(dead_code))]
fn publish_via_staged_rename(source: &Path, target: &Path) -> Result<(), AtomicCreateError> {
    let parent = target.parent().ok_or_else(|| {
        AtomicCreateError::Other(FileError::failed(format!(
            "Path has no parent: {}",
            target.display()
        )))
    })?;
    let name = target.file_name().unwrap_or_default().to_string_lossy();
    let staging = temp_sibling(parent, &name);
    let staged = (|| -> Result<(), AtomicCreateError> {
        let mut reader = fs::File::open(source).map_err(atomic_create_error)?;
        let mut writer = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&staging)
            .map_err(atomic_create_error)?;
        #[cfg(test)]
        if FAIL_STAGED_COPY.with(|fail| fail.get()) {
            let mut first = [0u8; 1];
            let read = reader.read(&mut first).map_err(atomic_create_error)?;
            writer
                .write_all(&first[..read])
                .map_err(atomic_create_error)?;
            return Err(AtomicCreateError::Other(FileError::failed(
                "injected staged copy failure",
            )));
        }
        std::io::copy(&mut reader, &mut writer).map_err(atomic_create_error)?;
        writer.sync_all().map_err(atomic_create_error)
    })();
    if let Err(error) = staged {
        let _ = fs::remove_file(&staging);
        return Err(error);
    }
    #[cfg(test)]
    if let Some(content) =
        CREATE_TARGET_BEFORE_STAGED_RENAME.with(|pending| pending.borrow_mut().take())
    {
        if let Err(error) = fs::write(target, content) {
            let _ = fs::remove_file(&staging);
            return Err(atomic_create_error(error));
        }
    }
    match rename_no_replace_kernel(&staging, target) {
        Ok(()) => Ok(()),
        Err(error) if rename_flag_is_unsupported(&error) => {
            // No exclusive rename here (Android API 24-29): keep the content in
            // the complete, fsynced staging file and publish it with "refuse
            // anything at the target, then plain rename". A kill can never leave
            // partial content under the final name. The small window between
            // the check and the rename can only lose to a writer outside Amby.
            let published = publish_staging_check_then_rename(&staging, target);
            if let Err(error) = published {
                let _ = fs::remove_file(&staging);
                return Err(atomic_create_error(error));
            }
            Ok(())
        }
        Err(error) => {
            let _ = fs::remove_file(&staging);
            Err(atomic_create_error(error))
        }
    }
}

/// Last-resort publish of a complete staging file: refuse anything at `target`,
/// then a plain rename.
#[cfg(unix)]
#[cfg_attr(not(any(test, target_os = "android")), allow(dead_code))]
fn publish_staging_check_then_rename(staging: &Path, target: &Path) -> std::io::Result<()> {
    #[cfg(test)]
    if let Some(mut hook) = BEFORE_FALLBACK_PUBLISH.with(|h| h.borrow_mut().take()) {
        hook(staging).map_err(std::io::Error::other)?;
    }
    rename_check_then_move(staging, target)
}

/// Publish a fully prepared sibling file without replacing an existing target.
/// The target gets `temp` itself or a copy of it; callers remove `temp` afterwards if it is left.
/// macOS and Windows rename exclusively; elsewhere hard links give an all-or-nothing publish where supported. Filesystems that
/// reject them use a durable staging copy plus a locked publication record before reserving the
/// destination with `create_new` and copying into it; the reservation preserves the no-overwrite
/// guarantee, and reconciliation exposes the intact copy without overwriting an uncertain target.
pub fn publish_prepared_no_replace(temp: &Path, target: &Path) -> Result<(), AtomicCreateError> {
    publish_prepared_no_replace_owned(temp, target, None)
}

fn publish_prepared_no_replace_owned(
    temp: &Path,
    target: &Path,
    keep_temp: Option<&mut bool>,
) -> Result<(), AtomicCreateError> {
    #[cfg(test)]
    if let Some(content) = CREATE_TARGET_AT_PUBLISH.with(|pending| pending.borrow_mut().take()) {
        fs::write(target, content).map_err(atomic_create_error)?;
    }
    // macOS reports no file event when a file published as a hard link is deleted later, so the
    // watcher would miss it. Windows may refuse to replace such a file (os error 5) for a second or
    // more after it was made, longer than the retries last, though nothing holds it open. The
    // exclusive rename of both gives the same no-overwrite guarantee.
    #[cfg(any(target_os = "macos", windows))]
    if !hard_link_failure_is_forced() {
        match rename_no_replace_kernel(temp, target) {
            Err(error) if rename_flag_is_unsupported(&error) => {}
            other => return other.map_err(atomic_create_error),
        }
    }
    match retry_windows_io(|| create_hard_link(temp, target)) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {
            Err(AtomicCreateError::AlreadyExists)
        }
        // Android: stage then exclusive-rename, so a kill never leaves a
        // truncated file at the final name. Desktop keeps a recoverable
        // publication record alongside the complete staging copy.
        #[cfg(target_os = "android")]
        Err(error) if hard_link_is_unsupported(&error) => {
            let _ = keep_temp;
            publish_via_staged_rename(temp, target)
        }
        #[cfg(not(target_os = "android"))]
        Err(error) if hard_link_is_unsupported(&error) => {
            fallback_copy_temp_new(temp, target, keep_temp)
        }
        Err(error) => Err(atomic_create_error(error)),
    }
}

/// Rename `from` to `to` and fail with `AlreadyExists` instead of replacing a
/// file or directory that is already at `to`, even one that appeared a moment
/// ago. The check and the rename are one operation in the kernel
/// (`renameat2(RENAME_NOREPLACE)` on Linux and Android,
/// `renamex_np(RENAME_EXCL)` on macOS,
/// `MoveFileExW` without `MOVEFILE_REPLACE_EXISTING` on Windows). A filesystem
/// that does not support the flag falls back to "look, then rename", which is
/// the best a plain `rename` can do there.
pub fn rename_no_replace(from: &Path, to: &Path) -> std::io::Result<()> {
    match rename_no_replace_kernel(from, to) {
        Err(error) if rename_flag_is_unsupported(&error) => rename_check_then_move(from, to),
        other => other,
    }
}

/// Best available no-replace move without the kernel flag: refuse anything
/// already at `to` (file, folder or dangling link), then a plain rename.
fn rename_check_then_move(from: &Path, to: &Path) -> std::io::Result<()> {
    if fs::symlink_metadata(to).is_ok() {
        return Err(std::io::ErrorKind::AlreadyExists.into());
    }
    fs::rename(from, to)
}

/// `renameat2` is `__INTRODUCED_IN(30)` in bionic. Before that the app seccomp
/// filter may not list the syscall, and a filtered syscall kills the process
/// (SIGSYS) instead of returning ENOSYS, so it is never issued there.
#[cfg(any(test, target_os = "android"))]
fn renameat2_allowed_for_api(level: u32) -> bool {
    level >= 30
}

#[cfg(target_os = "android")]
fn device_api_level() -> u32 {
    use std::sync::OnceLock;
    static LEVEL: OnceLock<u32> = OnceLock::new();
    *LEVEL.get_or_init(|| {
        // Same source as android_get_device_api_level() (a static inline before API 29).
        let mut value = [0 as libc::c_char; 92];
        // SAFETY: the name is NUL-terminated and `value` is PROP_VALUE_MAX bytes.
        let len = unsafe {
            libc::__system_property_get(c"ro.build.version.sdk".as_ptr(), value.as_mut_ptr())
        };
        if len <= 0 {
            return 0; // unknown: assume old and avoid the syscall
        }
        let bytes: Vec<u8> = value[..len as usize].iter().map(|c| *c as u8).collect();
        String::from_utf8_lossy(&bytes).trim().parse().unwrap_or(0)
    })
}

fn kernel_rename_allowed() -> bool {
    #[cfg(test)]
    {
        if FORCE_RENAME_UNSUPPORTED.with(|forced| forced.get()) {
            return false;
        }
        if let Some(level) = FORCE_API_LEVEL.with(|level| level.get()) {
            return renameat2_allowed_for_api(level);
        }
    }
    #[cfg(target_os = "android")]
    return renameat2_allowed_for_api(device_api_level());
    #[cfg(not(target_os = "android"))]
    true
}

/// The kernel's atomic exclusive rename, or an `ENOSYS`-shaped error (without
/// touching anything) when it must not be issued.
fn rename_no_replace_kernel(from: &Path, to: &Path) -> std::io::Result<()> {
    if !kernel_rename_allowed() {
        #[cfg(unix)]
        return Err(std::io::Error::from_raw_os_error(libc::ENOSYS));
        #[cfg(not(unix))]
        return Err(std::io::ErrorKind::Unsupported.into());
    }
    rename_no_replace_os(from, to)
}

#[cfg(unix)]
fn rename_flag_is_unsupported(error: &std::io::Error) -> bool {
    // ENOSYS, EINVAL (flag rejected by the filesystem), ENOTSUP / EOPNOTSUPP.
    matches!(
        error.raw_os_error(),
        Some(code)
            if code == libc::ENOSYS
                || code == libc::EINVAL
                || code == libc::ENOTSUP
                || code == libc::EOPNOTSUPP
    )
}

#[cfg(not(unix))]
fn rename_flag_is_unsupported(error: &std::io::Error) -> bool {
    error.kind() == std::io::ErrorKind::Unsupported
}

#[cfg(unix)]
fn c_path(path: &Path) -> std::io::Result<std::ffi::CString> {
    use std::os::unix::ffi::OsStrExt;
    std::ffi::CString::new(path.as_os_str().as_bytes())
        .map_err(|_| std::io::Error::from(std::io::ErrorKind::InvalidInput))
}

#[cfg(any(target_os = "linux", target_os = "android"))]
fn rename_no_replace_os(from: &Path, to: &Path) -> std::io::Result<()> {
    let (from, to) = (c_path(from)?, c_path(to)?);
    // SAFETY: both pointers are valid NUL-terminated strings for the whole call.
    let result = unsafe {
        libc::syscall(
            libc::SYS_renameat2,
            libc::AT_FDCWD,
            from.as_ptr(),
            libc::AT_FDCWD,
            to.as_ptr(),
            libc::RENAME_NOREPLACE,
        )
    };
    if result == 0 {
        Ok(())
    } else {
        Err(std::io::Error::last_os_error())
    }
}

#[cfg(any(target_os = "linux", target_os = "android"))]
fn renameat2_exchange_os(from: &Path, to: &Path) -> std::io::Result<()> {
    if !kernel_rename_allowed() {
        return Err(std::io::Error::from_raw_os_error(libc::ENOSYS));
    }
    // `RENAME_EXCHANGE` is `1 << 1` (`2`) across Linux/Android UAPI (`linux/fs.h`).
    // Defining it directly avoids missing constant issues on older bionic `libc` targets.
    const RENAME_EXCHANGE: libc::c_uint = 2;
    let (from, to) = (c_path(from)?, c_path(to)?);
    // SAFETY: both pointers are valid NUL-terminated strings for the whole call.
    let result = unsafe {
        libc::syscall(
            libc::SYS_renameat2,
            libc::AT_FDCWD,
            from.as_ptr(),
            libc::AT_FDCWD,
            to.as_ptr(),
            RENAME_EXCHANGE,
        )
    };
    if result == 0 {
        Ok(())
    } else {
        Err(std::io::Error::last_os_error())
    }
}

#[cfg(target_os = "macos")]
fn renamex_np_os(from: &Path, to: &Path, flags: libc::c_uint) -> std::io::Result<()> {
    extern "C" {
        fn renamex_np(
            from: *const libc::c_char,
            to: *const libc::c_char,
            flags: libc::c_uint,
        ) -> libc::c_int;
    }
    let (from, to) = (c_path(from)?, c_path(to)?);
    // SAFETY: both pointers are valid NUL-terminated strings for the whole call.
    let result = unsafe { renamex_np(from.as_ptr(), to.as_ptr(), flags) };
    if result == 0 {
        Ok(())
    } else {
        Err(std::io::Error::last_os_error())
    }
}

#[cfg(target_os = "macos")]
fn rename_no_replace_os(from: &Path, to: &Path) -> std::io::Result<()> {
    renamex_np_os(from, to, libc::RENAME_EXCL)
}

#[cfg(windows)]
#[path = "atomic_hold.rs"]
mod atomic_hold;
#[cfg(any(target_os = "macos", target_os = "linux", target_os = "android"))]
#[path = "atomic_swap.rs"]
mod atomic_swap;
#[cfg(target_os = "macos")]
pub(crate) use atomic_swap::path_lacks_exchange;

/// A path for a direct Windows call. The standard library makes long paths verbatim by itself; a
/// direct call has to do it, or it fails from 260 characters on.
#[cfg(windows)]
fn windows_api_path(path: &Path) -> std::io::Result<Vec<u16>> {
    use std::os::windows::ffi::OsStrExt;
    const SHORT_ENOUGH: usize = 240;
    let units = |text: &str| -> Vec<u16> { text.encode_utf16().collect() };
    let mut wide: Vec<u16> = path.as_os_str().encode_wide().collect();
    if wide.len() >= SHORT_ENOUGH && !wide.starts_with(&units(r"\\?\")) {
        wide = std::path::absolute(path)?
            .as_os_str()
            .encode_wide()
            .collect();
        wide = if wide.starts_with(&units(r"\\")) {
            [units(r"\\?\UNC\"), wide[2..].to_vec()].concat()
        } else {
            [units(r"\\?\"), wide].concat()
        };
    }
    wide.push(0);
    Ok(wide)
}

#[cfg(windows)]
fn rename_no_replace_os(from: &Path, to: &Path) -> std::io::Result<()> {
    use windows_sys::Win32::Storage::FileSystem::MoveFileExW;
    let (from, to) = (windows_api_path(from)?, windows_api_path(to)?);
    // Flags 0: no MOVEFILE_REPLACE_EXISTING, so an existing target is an error
    // (ERROR_ALREADY_EXISTS / ERROR_FILE_EXISTS, both mapped to AlreadyExists).
    // Retry transient Windows ACCESS_DENIED (5) / SHARING_VIOLATION (32) errors
    // from antivirus scanners or NTFS DELETE_PENDING states.
    rename_with_retry(|| {
        // SAFETY: both buffers are NUL-terminated and live for the whole call.
        let ok = unsafe { MoveFileExW(from.as_ptr(), to.as_ptr(), 0) };
        if ok != 0 {
            Ok(())
        } else {
            Err(std::io::Error::last_os_error())
        }
    })
}

#[cfg(not(any(
    target_os = "linux",
    target_os = "android",
    target_os = "macos",
    windows
)))]
fn rename_no_replace_os(from: &Path, to: &Path) -> std::io::Result<()> {
    if fs::symlink_metadata(to).is_ok() {
        return Err(std::io::ErrorKind::AlreadyExists.into());
    }
    fs::rename(from, to)
}

pub(crate) fn retry_windows_io<T, F>(mut op: F) -> std::io::Result<T>
where
    F: FnMut() -> std::io::Result<T>,
{
    let mut attempts = 0;
    loop {
        match op() {
            Ok(value) => return Ok(value),
            Err(err) => {
                attempts += 1;
                let is_retryable = if cfg!(windows) {
                    matches!(err.raw_os_error(), Some(5) | Some(32) | Some(33))
                } else {
                    #[cfg(test)]
                    {
                        matches!(err.raw_os_error(), Some(5) | Some(32) | Some(33))
                    }
                    #[cfg(not(test))]
                    {
                        false
                    }
                };

                if is_retryable && attempts <= 10 {
                    let sleep_ms = 5_u64
                        .saturating_mul(3_u64.saturating_pow(attempts - 1))
                        .min(250);
                    std::thread::sleep(std::time::Duration::from_millis(sleep_ms));
                    continue;
                }
                return Err(err);
            }
        }
    }
}

pub(crate) fn rename_with_retry<F>(rename_op: F) -> std::io::Result<()>
where
    F: FnMut() -> std::io::Result<()>,
{
    retry_windows_io(rename_op)
}

pub fn atomic_rename_with_retry(from: &Path, to: &Path) -> std::io::Result<()> {
    rename_with_retry(|| fs::rename(from, to))
}

/// Test only: another program creates the target right before the next no-replace publication.
#[cfg(test)]
pub(crate) fn create_target_at_publish(content: &[u8]) {
    CREATE_TARGET_AT_PUBLISH.with(|pending| pending.replace(Some(content.to_vec())));
}

/// Create a new directory, retrying transient Windows ACCESS_DENIED / SHARING_VIOLATION
/// errors (such as NTFS DELETE_PENDING right after a rollback or antivirus scans).
pub(crate) fn create_dir_with_retry(path: &Path) -> std::io::Result<()> {
    retry_windows_io(|| fs::create_dir(path))
}

/// Create a directory tree, retrying transient Windows ACCESS_DENIED / SHARING_VIOLATION errors.
pub(crate) fn create_dir_all_with_retry(path: &Path) -> std::io::Result<()> {
    retry_windows_io(|| fs::create_dir_all(path))
}

/// Remove a file, retrying transient Windows ACCESS_DENIED / SHARING_VIOLATION errors.
pub(crate) fn remove_file_with_retry(path: &Path) -> std::io::Result<()> {
    retry_windows_io(|| fs::remove_file(path))
}

/// Write a complete replacement beside the target, sync it to disk, then
/// rename it into place. A unique sibling avoids collisions between concurrent
/// writes and keeps a crash from leaving a truncated user file at `path`.
pub fn atomic_write_bytes(path: &Path, content: &[u8]) -> Result<(), FileError> {
    atomic_write_bytes_checked(path, content, || Ok(()))
}

/// Why [`replace_bytes`] did not replace the file. In both cases the file is as it was, unless
/// `Failed` came after the rename (the folder could not be synced).
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ReplaceError {
    /// The file no longer holds the bytes the caller read: somebody else wrote or removed it.
    Changed,
    Failed(FileError),
}

impl std::fmt::Display for ReplaceError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Changed => write!(formatter, "The file changed meanwhile; nothing was written"),
            Self::Failed(error) => write!(formatter, "{error}"),
        }
    }
}

impl From<ReplaceError> for String {
    fn from(error: ReplaceError) -> Self {
        error.to_string()
    }
}

/// Replaces a file of the vault only while it still holds `expected`, the bytes the new content
/// was made from. The look and the replacement happen under the text lock, so a save of the CLI,
/// MCP or sync cannot fall between them; another program is left only that instant.
pub fn replace_bytes(
    vault: &Path,
    path: &Path,
    expected: &[u8],
    content: &[u8],
) -> Result<(), ReplaceError> {
    write_bytes_over(vault, path, Some(expected), content)
}

/// [`replace_bytes`] for a file that may be new: `None` means there was no file, and one that
/// appeared since counts as changed.
pub(crate) fn write_bytes_over(
    vault: &Path,
    path: &Path,
    expected: Option<&[u8]>,
    content: &[u8],
) -> Result<(), ReplaceError> {
    let mut lock = None;
    let written = replace_checked(Some(vault), path, expected, content, || {
        lock = crate::paths::hold_text_write(vault)?;
        Ok(())
    });
    drop(lock);
    written
}

/// [`replace_bytes`] without taking the text lock: the vault is not known, or the caller holds the
/// lock on another thread. The comparison still comes right before the rename.
pub(crate) fn replace_unchanged(
    path: &Path,
    expected: &[u8],
    content: &[u8],
) -> Result<(), ReplaceError> {
    replace_checked(None, path, Some(expected), content, || Ok(()))
}

/// Publishes `temp`, a complete and synced sibling of `path`, only while `path` holds `expected`
/// (`None`: while nothing is there). The caller holds the text lock. `temp` is gone afterwards; it
/// stays only when it holds the last copy of what another program saved, so nobody else removes it.
pub fn publish_prepared_over(
    vault: &Path,
    temp: &Path,
    path: &Path,
    expected: Option<&[u8]>,
) -> Result<(), ReplaceError> {
    #[cfg(any(test, feature = "test-support"))]
    run_before_replace_hook(path);
    let (mut changed, mut keep_temp) = (false, false);
    let published = match expected {
        Some(expected) => replace_expected(
            Some(vault),
            temp,
            path,
            expected,
            || Ok(fs::read(temp)?.into()),
            &mut changed,
            &mut keep_temp,
        ),
        None => match publish_prepared_no_replace_owned(temp, path, Some(&mut keep_temp)) {
            Ok(()) => {
                let _ = fs::remove_file(temp);
                Ok(())
            }
            Err(AtomicCreateError::AlreadyExists) => {
                changed = true;
                Err(FileError::failed(ReplaceError::Changed.to_string()))
            }
            Err(AtomicCreateError::Other(error)) => Err(error),
        },
    };
    if let Err(error) = &published {
        if !keep_temp {
            let _ = fs::remove_file(temp);
        } else if temp.exists() {
            tracing::warn!(event = "atomic_swap_staging_retained", path = %temp.display(), %error);
        }
    }
    published.map_err(|error| match changed {
        true => ReplaceError::Changed,
        false => ReplaceError::Failed(error),
    })
}

/// Moves `tmp` over `path` while it holds `expected`; `content` gives the bytes of `tmp`.
fn replace_expected<'a>(
    vault: Option<&Path>,
    tmp: &Path,
    path: &Path,
    expected: &[u8],
    content: impl FnOnce() -> Result<std::borrow::Cow<'a, [u8]>, FileError>,
    changed: &mut bool,
    keep_tmp: &mut bool,
) -> Result<(), FileError> {
    #[cfg(any(target_os = "macos", target_os = "linux", target_os = "android"))]
    return atomic_swap::replace_expected_unix(
        vault,
        tmp,
        path,
        expected,
        &content()?,
        changed,
        keep_tmp,
    );
    #[cfg(windows)]
    {
        let _ = (vault, content, keep_tmp);
        atomic_hold::replace_expected_windows(tmp, path, expected, changed)
    }
    #[cfg(not(any(
        target_os = "macos",
        target_os = "linux",
        target_os = "android",
        windows
    )))]
    {
        let _ = (vault, content, keep_tmp);
        if fs::read(path).is_ok_and(|current| current == expected) {
            return atomic_rename_with_retry(tmp, path).map_err(Into::into);
        }
        *changed = true;
        Err(FileError::failed(ReplaceError::Changed.to_string()))
    }
}

/// Caller must hold the text lock or acquire it in the final check.
pub(crate) fn replace_checked(
    vault: Option<&Path>,
    path: &Path,
    expected: Option<&[u8]>,
    content: &[u8],
    before_compare: impl FnOnce() -> Result<(), FileError>,
) -> Result<(), ReplaceError> {
    let mut changed = false;
    write_staged_with_cleanup(path, content, |tmp, keep_tmp| {
        before_compare()?;
        if let Some(expected) = expected {
            return replace_expected(
                vault,
                tmp,
                path,
                expected,
                || Ok(content.into()),
                &mut changed,
                keep_tmp,
            );
        } else {
            // Absence must hold at publication, even for writers outside the text lock.
            match publish_prepared_no_replace_owned(tmp, path, Some(keep_tmp)) {
                Ok(()) => {
                    let _ = fs::remove_file(tmp);
                    return Ok(());
                }
                Err(AtomicCreateError::AlreadyExists) => {}
                Err(AtomicCreateError::Other(error)) => return Err(error),
            }
        }
        changed = true;
        Err(FileError::failed(ReplaceError::Changed.to_string()))
    })
    .map_err(|error| match changed {
        true => ReplaceError::Changed,
        false => ReplaceError::Failed(error),
    })
}

pub(crate) fn atomic_write_bytes_checked(
    path: &Path,
    content: &[u8],
    before_publish: impl FnOnce() -> Result<(), FileError>,
) -> Result<(), FileError> {
    write_staged_with_cleanup(path, content, |tmp, _keep_tmp| {
        before_publish()?;
        atomic_rename_with_retry(tmp, path)?;
        Ok(())
    })
}

fn write_staged_with_cleanup(
    path: &Path,
    content: &[u8],
    publish: impl FnOnce(&Path, &mut bool) -> Result<(), FileError>,
) -> Result<(), FileError> {
    let parent = path.parent().ok_or_else(|| {
        FileError::failed(format!("Path has no parent: {}", path.to_string_lossy()))
    })?;
    create_dir_all_with_retry(parent)?;
    let name = path.file_name().unwrap_or_default().to_string_lossy();
    let tmp = temp_sibling(parent, &name);

    let nth_fault = nth_write_fault();
    // A previous process may have left the only copy of a displaced
    // save here. Cleanup starts only after we create our own sibling.
    let mut file = retry_windows_io(|| {
        fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&tmp)
    })?;
    let mut keep_tmp = false;
    let write_result = (|| -> Result<(), FileError> {
        if nth_fault == Some(false) {
            return Err(FileError::failed(
                "injected atomic-write failure before publish",
            ));
        }
        fail_if_requested(1)?;
        file.write_all(content)?;
        fail_if_requested(2)?;
        file.sync_all()?;
        fail_if_requested(3)?;
        drop(file);
        copy_existing_permissions(path, &tmp);
        fail_if_requested(4)?;
        #[cfg(any(test, feature = "test-support"))]
        run_before_replace_hook(path);
        publish(&tmp, &mut keep_tmp)?;
        if nth_fault == Some(true) {
            #[cfg(any(test, feature = "test-support"))]
            if ABORT_AT_FAULT.with(|abort| abort.get()) {
                std::process::abort();
            }
            return Err(FileError::failed(
                "injected atomic-write failure after publish",
            ));
        }
        sync_parent_directory(parent)
    })();
    if let Err(error) = &write_result {
        if keep_tmp && tmp.exists() {
            tracing::warn!(event = "atomic_swap_staging_retained", path = %tmp.display(), %error);
        }
    }
    if write_result.is_err() && !keep_tmp {
        let _ = fs::remove_file(&tmp);
    }
    write_result
}

/// Copies `source` over `path` through a temporary sibling, so a copy that fails leaves what was
/// at `path`. The sibling is filled by `fs::copy`: it streams, and takes along the permissions and
/// what the system keeps with a file (extended attributes, `Zone.Identifier`). A `path` that may
/// not be written is refused, as `fs::copy` onto it would be.
pub fn atomic_copy_file(source: &Path, path: &Path) -> Result<(), FileError> {
    let parent = path.parent().ok_or_else(|| {
        FileError::failed(format!("Path has no parent: {}", path.to_string_lossy()))
    })?;
    // The rename would replace a protected file; ask for the access a plain copy needs.
    match retry_windows_io(|| fs::OpenOptions::new().write(true).open(path)) {
        Ok(_) => {}
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => return Err(error.into()),
    }
    let name = path.file_name().unwrap_or_default().to_string_lossy();
    let tmp = temp_sibling(parent, &name);

    let nth_fault = nth_write_fault();
    // `fs::copy` must make the sibling itself: filling a reserved file, macOS rewrites the
    // quarantine record. The name is this process's own, and a leftover under it is not touched.
    if fs::symlink_metadata(&tmp).is_ok() {
        return Err(std::io::Error::from(std::io::ErrorKind::AlreadyExists).into());
    }
    let copy_result = (|| -> Result<(), FileError> {
        fs::copy(source, &tmp)?;
        // A file locked in Finder passes its lock on, which would hold the temporary file.
        clear_file_flags(&tmp)?;
        if nth_fault == Some(false) {
            return Err(FileError::failed(
                "injected atomic-write failure before publish",
            ));
        }
        flush_copy(&tmp)?;
        atomic_rename_with_retry(&tmp, path)?;
        sync_parent_directory(parent)
    })();
    if copy_result.is_err() {
        remove_copy(&tmp);
    }
    copy_result
}

#[cfg(target_os = "macos")]
fn clear_file_flags(path: &Path) -> std::io::Result<()> {
    use std::os::macos::fs::MetadataExt;
    use std::os::unix::ffi::OsStrExt;
    let locking = libc::UF_IMMUTABLE | libc::UF_APPEND;
    let flags = fs::metadata(path)?.st_flags();
    if flags & locking == 0 {
        return Ok(());
    }
    let path = std::ffi::CString::new(path.as_os_str().as_bytes())?;
    // SAFETY: the path is NUL-terminated.
    match unsafe { libc::chflags(path.as_ptr(), flags & !locking) } {
        0 => Ok(()),
        _ => Err(std::io::Error::last_os_error()),
    }
}

#[cfg(not(target_os = "macos"))]
fn clear_file_flags(_path: &Path) -> std::io::Result<()> {
    Ok(())
}

#[cfg(not(windows))]
fn flush_copy(path: &Path) -> std::io::Result<()> {
    fs::File::open(path)?.sync_all()
}

/// Windows flushes only through write access, which a copy of a read-only file does not give.
#[cfg(windows)]
fn flush_copy(path: &Path) -> std::io::Result<()> {
    match fs::OpenOptions::new().write(true).open(path) {
        Ok(file) => file.sync_all(),
        Err(error) if error.kind() == std::io::ErrorKind::PermissionDenied => Ok(()),
        Err(error) => Err(error),
    }
}

fn remove_copy(path: &Path) {
    // Windows does not delete a read-only file.
    #[cfg(windows)]
    if let Ok(metadata) = fs::metadata(path) {
        let mut permissions = metadata.permissions();
        #[allow(clippy::permissions_set_readonly_false)]
        permissions.set_readonly(false);
        let _ = fs::set_permissions(path, permissions);
    }
    let _ = fs::remove_file(path);
}

/// Create a new binary file without ever replacing an existing one. The shared
/// publish helper prefers an all-or-nothing hard link and falls back to a
/// create_new reservation plus synced stream copy where hard links are absent.
pub fn atomic_write_bytes_new(path: &Path, content: &[u8]) -> Result<(), AtomicCreateError> {
    let parent = path.parent().ok_or_else(|| {
        AtomicCreateError::Other(FileError::failed(format!(
            "Path has no parent: {}",
            path.display()
        )))
    })?;
    create_dir_all_with_retry(parent).map_err(|error| AtomicCreateError::Other(error.into()))?;
    let name = path.file_name().unwrap_or_default().to_string_lossy();
    let tmp = temp_sibling(parent, &name);

    let mut keep_tmp = true;
    let write_result = (|| -> Result<(), AtomicCreateError> {
        let mut file = retry_windows_io(|| {
            fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&tmp)
        })
        .map_err(|error| AtomicCreateError::Other(error.into()))?;
        keep_tmp = false;
        file.write_all(content)
            .map_err(|error| AtomicCreateError::Other(error.into()))?;
        file.sync_all()
            .map_err(|error| AtomicCreateError::Other(error.into()))?;
        drop(file);
        publish_prepared_no_replace_owned(&tmp, path, Some(&mut keep_tmp))?;
        // The target is now safely published. A stale temp link is harmless,
        // but remove it eagerly so it cannot clutter the user vault.
        let _ = fs::remove_file(&tmp);
        sync_parent_directory(parent).map_err(AtomicCreateError::Other)?;
        Ok(())
    })();
    if write_result.is_err() && !keep_tmp {
        let _ = fs::remove_file(&tmp);
    }
    write_result
}

/// Atomically copy a file to a new destination without replacing an existing file.
/// Reads via streaming buffer to avoid allocating the whole source file in memory,
/// enforces `max_bytes`, fsyncs, and uses the shared no-replace publisher.
pub fn atomic_copy_file_new(
    source: &Path,
    path: &Path,
    max_bytes: u64,
) -> Result<u64, AtomicCreateError> {
    let reader = fs::File::open(source).map_err(|error| AtomicCreateError::Other(error.into()))?;
    atomic_copy_reader_new(reader, path, max_bytes, |_| {})
}

/// Stream an already-open source through the same no-replace publisher as a file copy.
/// The observer can fingerprint the fully synced sibling before a watcher sees the final name.
pub fn atomic_copy_reader_new(
    mut reader: impl Read,
    path: &Path,
    max_bytes: u64,
    before_publish: impl FnOnce(&Path),
) -> Result<u64, AtomicCreateError> {
    let parent = path.parent().ok_or_else(|| {
        AtomicCreateError::Other(FileError::failed(format!(
            "Path has no parent: {}",
            path.display()
        )))
    })?;
    create_dir_all_with_retry(parent).map_err(|error| AtomicCreateError::Other(error.into()))?;
    let name = path.file_name().unwrap_or_default().to_string_lossy();
    let tmp = temp_sibling(parent, &name);

    let mut writer = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&tmp)
        .map_err(|error| AtomicCreateError::Other(error.into()))?;
    let mut keep_tmp = false;
    let copy_result = (|| -> Result<u64, AtomicCreateError> {
        let mut total_copied: u64 = 0;
        let mut buffer = [0u8; 64 * 1024];
        loop {
            let read_bytes = reader
                .read(&mut buffer)
                .map_err(|error| AtomicCreateError::Other(error.into()))?;
            if read_bytes == 0 {
                break;
            }
            total_copied += read_bytes as u64;
            if total_copied > max_bytes {
                return Err(AtomicCreateError::Other(FileError::failed(format!(
                    "File size exceeds maximum allowed limit ({max_bytes} bytes)"
                ))));
            }
            writer
                .write_all(&buffer[..read_bytes])
                .map_err(|error| AtomicCreateError::Other(error.into()))?;
        }

        writer
            .sync_all()
            .map_err(|error| AtomicCreateError::Other(error.into()))?;
        drop(writer);

        before_publish(&tmp);
        publish_prepared_no_replace_owned(&tmp, path, Some(&mut keep_tmp))?;

        let _ = fs::remove_file(&tmp);
        sync_parent_directory(parent).map_err(AtomicCreateError::Other)?;
        Ok(total_copied)
    })();

    if copy_result.is_err() && !keep_tmp {
        let _ = fs::remove_file(&tmp);
    }
    copy_result
}

/// Text wrapper for [`atomic_write_bytes_new`].
pub fn atomic_write_new(path: &Path, content: &str) -> Result<(), AtomicCreateError> {
    atomic_write_bytes_new(path, content.as_bytes())
}

#[cfg(test)]
#[path = "atomic_fs_test.rs"]
mod tests;
