use crate::file_error::FileError;
use crate::vault_context::VaultContext;
use std::ffi::OsString;
use std::fs;
use std::path::{Path, PathBuf};

/// Compatibility name for commands that use only the active vault root. It is
/// the same managed state as the SQLite connection, never a second mutex.
pub type VaultScope = VaultContext;

/// Resolve `candidate` and verify it stays within `vault`. Works for paths that
/// don't exist yet (a file about to be created): the longest existing ancestor
/// is canonicalized (resolving symlinks), then the remaining tail is appended
/// after rejecting `..` traversal. Returns the resolved real path on success.
///
/// Security follow-up: this pathname-based check reduces traversal and symlink
/// escapes but cannot eliminate a post-check symlink-swap (TOCTOU) race. Evaluate
/// a cross-platform directory-handle API such as `cap-std`; Unix-only `openat`
/// is not sufficient for the Windows target.
pub fn confine(vault: &Path, candidate: &Path) -> Result<PathBuf, FileError> {
    // Reject traversal syntactically before Win32 interprets a verbatim path.
    // Otherwise '\\?\...\..' can fail as an opaque OS error before scoping.
    if candidate
        .components()
        .any(|part| matches!(part, std::path::Component::ParentDir))
    {
        return Err(FileError::unsafe_path(format!(
            "Path escapes vault: {}",
            candidate.display()
        )));
    }
    #[cfg(windows)]
    for component in candidate.components() {
        if let std::path::Component::Normal(name) = component {
            let name = name.to_string_lossy();
            let stem = name.split('.').next().unwrap_or("").to_ascii_uppercase();
            let device = matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
                || (stem.starts_with("COM") || stem.starts_with("LPT"))
                    && stem.len() == 4
                    && matches!(stem.as_bytes()[3], b'1'..=b'9');
            if device
                || name.ends_with(['.', ' '])
                || name.contains([':', '<', '>', '"', '|', '?', '*'])
            {
                return Err(FileError::unsafe_path(format!(
                    "Invalid Windows path component: {name}"
                )));
            }
        }
    }
    let vault_real = vault.canonicalize().map_err(|error| {
        FileError::from(error).context(format!("Vault not accessible ({})", vault.display()))
    })?;

    let mut existing = candidate.to_path_buf();
    let mut tail: Vec<OsString> = Vec::new();
    while !existing.exists() {
        let Some(name) = existing.file_name().map(|n| n.to_os_string()) else {
            break;
        };
        tail.push(name);
        match existing.parent() {
            Some(parent) => existing = parent.to_path_buf(),
            None => break,
        }
    }

    let mut resolved = existing.canonicalize().map_err(|error| {
        FileError::from(error).context(format!("Path not accessible ({})", existing.display()))
    })?;
    for name in tail.iter().rev() {
        if name == ".." {
            return Err(FileError::unsafe_path(format!(
                "Path escapes vault: {}",
                candidate.display()
            )));
        }
        if name == "." {
            continue;
        }
        resolved.push(name);
    }

    if resolved.starts_with(&vault_real) {
        Ok(resolved)
    } else {
        Err(FileError::unsafe_path(format!(
            "Path escapes vault: {}",
            candidate.display()
        )))
    }
}

/// Guard a raw path against the active vault scope (managed state).
pub fn guard(context: &VaultContext, candidate: &str) -> Result<PathBuf, FileError> {
    confine(
        &context
            .root()
            .map_err(|error| FileError::failed(error.to_string()))?,
        Path::new(candidate),
    )
}

/// Resolve a *relative* path `rel` under `root` and verify it stays inside.
/// `root` must already exist (callers create it first). Rejects absolute paths
/// and `..` traversal — used by the app-data / vault-meta storage commands where
/// the webview supplies only a relative file name (e.g. `blocks/<id>.json`).
pub fn confine_rel(root: &Path, rel: &str) -> Result<PathBuf, FileError> {
    let rel_path = Path::new(rel);
    if rel_path.has_root()
        || rel_path
            .components()
            .any(|part| matches!(part, std::path::Component::Prefix(_)))
    {
        return Err(FileError::unsafe_path(format!(
            "Path must be relative: {rel}"
        )));
    }
    confine(root, &root.join(rel_path))
}

/// Reject symlinks even when they point back inside the root. Inspect lexical
/// components before canonicalization; the selected root itself may be an OS
/// alias (for example /var on macOS). Like `confine`, this is not a protection
/// against another process replacing a directory after the check.
pub fn confine_rel_no_symlinks(root: &Path, rel: &str) -> Result<PathBuf, FileError> {
    let root = root.canonicalize()?;
    let mut candidate = root.clone();
    if rel.is_empty() {
        return Err(FileError::unsafe_path("Path must not be empty"));
    }
    for component in Path::new(rel).components() {
        let std::path::Component::Normal(name) = component else {
            return Err(FileError::unsafe_path(format!(
                "Unsafe relative path: {rel}"
            )));
        };
        candidate.push(name);
        match std::fs::symlink_metadata(&candidate) {
            Ok(metadata) if metadata.file_type().is_symlink() => {
                return Err(FileError::unsafe_path(format!(
                    "Symbolic links are not allowed: {rel}"
                )));
            }
            Ok(_) => {}
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(error.into()),
        }
    }
    confine(&root, &candidate)
}

/// A private advisory lock shared by cooperating Amby processes. Keep the
/// empty lock file in place so all holders refer to the same filesystem entry.
pub(crate) fn lock_vault_file(vault: &Path, relative: &str) -> Result<fs::File, FileError> {
    let file = open_vault_lock(vault, relative)?;
    file.lock()?;
    Ok(file)
}

// Android shared storage uses FUSE, which can return ENOSYS for flock.
// Keep advisory locks in the app sandbox across all opens of the same volume path.
#[cfg(target_os = "android")]
static ANDROID_LOCK_HOME: std::sync::OnceLock<PathBuf> = std::sync::OnceLock::new();

#[cfg(target_os = "android")]
pub fn set_android_lock_home(home: PathBuf) {
    ANDROID_LOCK_HOME.get_or_init(|| home);
}

#[cfg(any(test, target_os = "android"))]
fn shared_lock_path(home: &Path, vault: &Path, relative: &str) -> PathBuf {
    use sha2::{Digest, Sha256};
    let mut digest = Sha256::new();
    digest.update(vault.as_os_str().as_encoded_bytes());
    digest.update([0]);
    digest.update(relative.as_bytes());
    home.join(format!("{:x}.lock", digest.finalize()))
}

#[cfg(test)]
#[test]
fn shared_storage_locks_separate_vaults_and_operations() {
    let locks = Path::new("private");
    let path = |name: &str, action: &str| shared_lock_path(locks, Path::new(name), action);
    let first = path("/storage/0/Notes", "text");
    assert_eq!(first.parent(), Some(locks));
    assert_ne!(first, path("/storage/1/Notes", "text"));
    assert_ne!(first, path("/storage/0/Notes", "history"));
}

pub(crate) fn open_vault_lock(vault: &Path, relative: &str) -> Result<fs::File, FileError> {
    let path = confine_rel_no_symlinks(vault, relative)?;
    #[cfg(target_os = "android")]
    let path = if path.starts_with("/storage") {
        let home = ANDROID_LOCK_HOME
            .get()
            .ok_or_else(|| FileError::failed("Missing lock directory"))?;
        shared_lock_path(home, &vault.canonicalize()?, relative)
    } else {
        path
    };
    let parent = path
        .parent()
        .ok_or_else(|| FileError::failed("Lock path has no parent"))?;
    fs::create_dir_all(parent)?;
    if fs::symlink_metadata(&path).is_ok_and(|metadata| !metadata.is_file()) {
        return Err(FileError::failed("Vault lock is not a file"));
    }
    let file = fs::OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(path)?;
    if !file.metadata()?.is_file() {
        return Err(FileError::failed("Vault lock is not a file"));
    }
    Ok(file)
}

const TEXT_LOCK: &str = ".amby/text-write.lock";

thread_local! {
    /// The vaults whose text lock this thread holds: a second `flock` of the same file would
    /// wait for the first one forever.
    static HELD_TEXT_LOCKS: std::cell::RefCell<Vec<PathBuf>> = const { std::cell::RefCell::new(Vec::new()) };
}

/// The text lock of a vault, released on drop by the thread that took it.
#[derive(Debug)]
pub struct TextWriteLock {
    vault: PathBuf,
    _file: fs::File,
    _this_thread: std::marker::PhantomData<*const ()>,
}

impl TextWriteLock {
    fn new(vault: &Path, file: fs::File) -> Self {
        let vault = lock_key(vault);
        HELD_TEXT_LOCKS.with(|held| held.borrow_mut().push(vault.clone()));
        Self {
            vault,
            _file: file,
            _this_thread: std::marker::PhantomData,
        }
    }
}

impl Drop for TextWriteLock {
    fn drop(&mut self) {
        HELD_TEXT_LOCKS.with(|held| {
            let mut held = held.borrow_mut();
            if let Some(index) = held.iter().rposition(|vault| *vault == self.vault) {
                held.remove(index);
            }
        });
    }
}

fn lock_key(vault: &Path) -> PathBuf {
    vault.canonicalize().unwrap_or_else(|_| vault.to_path_buf())
}

/// Coordinate simple text writes with the desktop save revision check. Every writer of a note or
/// of a synced file holds it from its last look at the file until the replacement: the desktop,
/// the CLI, MCP and sync are kept apart by nothing else (`mutation_gate` is one process only).
pub fn lock_text_write(vault: &Path) -> Result<TextWriteLock, FileError> {
    if holds_text_write(vault) {
        // Waiting for ourselves would hang the operation for good.
        return Err(FileError::failed(
            "The text lock is held by this operation already",
        ));
    }
    Ok(TextWriteLock::new(
        vault,
        lock_vault_file(vault, TEXT_LOCK)?,
    ))
}

/// [`lock_text_write`] for code that also runs inside an operation holding the lock: `None` when
/// this thread has it already.
pub fn hold_text_write(vault: &Path) -> Result<Option<TextWriteLock>, FileError> {
    if holds_text_write(vault) {
        return Ok(None);
    }
    lock_text_write(vault).map(Some)
}

fn holds_text_write(vault: &Path) -> bool {
    let key = lock_key(vault);
    HELD_TEXT_LOCKS.with(|held| held.borrow().contains(&key))
}

/// An index transaction must never wait for a writer that may need SQLite.
pub(crate) fn try_lock_text_write(vault: &Path) -> Result<Option<TextWriteLock>, FileError> {
    let file = open_vault_lock(vault, TEXT_LOCK)?;
    match file.try_lock() {
        Ok(()) => Ok(Some(TextWriteLock::new(vault, file))),
        Err(fs::TryLockError::WouldBlock) => Ok(None),
        Err(fs::TryLockError::Error(error)) => Err(error.into()),
    }
}

const MAX_NAME_TRIES: u32 = 1_000;

/// `name`, or `stem 2.ext`, `stem 3.ext`... for the first one that is free in `dir`.
pub fn free_path(dir: &Path, name: &str) -> PathBuf {
    let first = dir.join(name);
    if fs::symlink_metadata(&first).is_err() {
        return first;
    }
    let (stem, ext) = match name.rfind('.') {
        Some(index) if index > 0 => (&name[..index], &name[index..]),
        _ => (name, ""),
    };
    for number in 2..MAX_NAME_TRIES {
        let candidate = dir.join(format!("{stem} {number}{ext}"));
        if fs::symlink_metadata(&candidate).is_err() {
            return candidate;
        }
    }
    dir.join(format!("{stem} {}{ext}", paths_unique_suffix()))
}

fn paths_unique_suffix() -> u128 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|elapsed| elapsed.as_nanos())
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    #[cfg(unix)]
    use std::os::unix::fs::symlink;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_dir(name: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("amby-paths-{name}-{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn allows_existing_path_inside_vault() {
        let vault = temp_dir("inside");
        let note = vault.join("note.md");
        fs::write(&note, "hi").unwrap();
        assert_eq!(
            confine(&vault, &note).unwrap(),
            note.canonicalize().unwrap()
        );
    }

    #[test]
    fn allows_not_yet_existing_path_inside_vault() {
        let vault = temp_dir("new");
        // Nested file that doesn't exist yet, parent dir also missing.
        assert_eq!(
            confine(&vault, &vault.join("sub/new.md")).unwrap(),
            vault.canonicalize().unwrap().join("sub/new.md")
        );
    }

    #[test]
    fn rejects_path_outside_vault() {
        let vault = temp_dir("outside");
        let outside = vault.parent().unwrap().join("secret.md");
        fs::write(&outside, "x").unwrap();
        assert!(confine(&vault, &outside).is_err());
    }

    #[test]
    fn rejects_dotdot_traversal() {
        let vault = temp_dir("traversal");
        let escape = vault.join("../../etc/passwd");
        assert!(confine(&vault, &escape).is_err());
    }

    #[test]
    fn rejects_sibling_with_a_matching_string_prefix() {
        let vault = temp_dir("prefix");
        let sibling = vault.parent().unwrap().join(format!(
            "{}-sibling",
            vault.file_name().unwrap().to_string_lossy()
        ));
        fs::create_dir_all(&sibling).unwrap();
        let outside = sibling.join("note.md");
        fs::write(&outside, "x").unwrap();

        assert!(confine(&vault, &outside).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn rejects_existing_path_through_a_symlink_outside_the_vault() {
        let vault = temp_dir("symlink-existing");
        let outside = temp_dir("symlink-existing-outside");
        let secret = outside.join("secret.md");
        fs::write(&secret, "x").unwrap();
        symlink(&outside, vault.join("escape")).unwrap();

        assert!(confine(&vault, &vault.join("escape/secret.md")).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn rejects_missing_file_under_a_symlinked_parent_outside_the_vault() {
        let vault = temp_dir("symlink-new");
        let outside = temp_dir("symlink-new-outside");
        symlink(&outside, vault.join("escape")).unwrap();

        assert!(confine(&vault, &vault.join("escape/new.md")).is_err());
    }

    #[test]
    fn confine_rel_allows_nested_relative() {
        let root = temp_dir("rel-ok");
        assert!(confine_rel(&root, "blocks/abc.json").is_ok());
    }

    #[test]
    fn confine_rel_rejects_absolute_and_escape() {
        let root = temp_dir("rel-bad");
        assert!(confine_rel(&root, "/etc/passwd").is_err());
        assert!(confine_rel(&root, "../escape.json").is_err());
    }

    #[cfg(windows)]
    #[test]
    fn windows_relative_api_rejects_drive_unc_device_and_stream_paths() {
        let root = temp_dir("windows-paths");
        for path in [
            r"C:\outside.md",
            r"C:outside.md",
            r"\outside.md",
            r"\\server\share\outside.md",
            r"..\outside.md",
            "CON.md",
            "NUL",
            "LPT1.txt",
            "Note.md:stream",
            "trailing.",
            "trailing ",
        ] {
            assert!(confine_rel(&root, path).is_err(), "{path}");
        }
        assert!(confine_rel(&root, r"folder\Unicode 日本語.md").is_ok());
        fs::remove_dir_all(root).unwrap();
    }

    #[cfg(windows)]
    #[test]
    #[ignore = "requires Windows symlink permission; run explicitly and record result"]
    fn windows_symlink_escape_is_rejected() {
        let root = temp_dir("windows-link");
        let outside = temp_dir("windows-link-outside");
        let link = root.join("escape");
        std::os::windows::fs::symlink_dir(&outside, &link)
            .expect("Windows symlink permission required");
        let result = confine_rel(&root, r"escape\new.md");
        fs::remove_dir(&link).unwrap();
        fs::remove_dir_all(root).unwrap();
        fs::remove_dir_all(outside).unwrap();
        assert!(result.is_err());
    }

    #[cfg(windows)]
    #[test]
    fn windows_junction_escape_is_rejected_without_symlink_privilege() {
        let root = temp_dir("windows-junction");
        let outside = temp_dir("windows-junction-outside");
        fs::write(outside.join("secret.md"), "outside").unwrap();
        let link = root.join("escape");
        let status = std::process::Command::new("cmd.exe")
            .args(["/d", "/c", "mklink", "/J"])
            .arg(&link)
            .arg(&outside)
            .status()
            .expect("run mklink for disposable directories");
        assert!(status.success(), "create disposable junction");

        let existing = confine_rel(&root, r"escape\secret.md");
        let not_yet_existing = confine_rel(&root, r"escape\new.md");

        fs::remove_dir(&link).unwrap();
        fs::remove_dir_all(root).unwrap();
        fs::remove_dir_all(outside).unwrap();
        assert!(existing.is_err());
        assert!(not_yet_existing.is_err());
    }
}
