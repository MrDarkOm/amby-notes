//! The default app-private vault of a mobile build, created without a folder picker.
//!
//! Compiled on every target so the host test suite covers it; only the mobile `open_vault`
//! calls it. It never replaces, empties or deletes anything: a missing folder is created with
//! `create_dir` (fails when it exists), an existing folder is reused as it is.

use std::io::ErrorKind;
use std::path::{Path, PathBuf};

/// Folder name of the private mobile vault inside the vaults base directory.
pub const MOBILE_VAULT_NAME: &str = "Amby";

/// Resolve the mobile vault under `base`, creating it when missing, and return its canonical path.
///
/// Refuses (without touching anything) a leaf that is not a plain directory, including a symlink,
/// and a result whose real location is outside the real `base`.
#[cfg_attr(not(any(mobile, test)), allow(dead_code))]
pub fn ensure_mobile_vault(base: &Path) -> Result<PathBuf, String> {
    std::fs::create_dir_all(base).map_err(|error| format!("Vault base unavailable: {error}"))?;
    let real_base = base
        .canonicalize()
        .map_err(|error| format!("Vault base unavailable: {error}"))?;
    let vault = real_base.join(MOBILE_VAULT_NAME);
    match std::fs::symlink_metadata(&vault) {
        Ok(meta) if meta.file_type().is_dir() => {}
        Ok(_) => return Err("Mobile vault path is not a folder".to_string()),
        Err(error) if error.kind() == ErrorKind::NotFound => {
            if let Err(error) = std::fs::create_dir(&vault) {
                // Lost a race to another creator: reuse only if it is now a plain directory.
                let is_dir = error.kind() == ErrorKind::AlreadyExists
                    && std::fs::symlink_metadata(&vault)
                        .map(|meta| meta.file_type().is_dir())
                        .unwrap_or(false);
                if !is_dir {
                    return Err(format!("Mobile vault could not be created: {error}"));
                }
            }
        }
        Err(error) => return Err(format!("Mobile vault not accessible: {error}")),
    }
    let real = vault
        .canonicalize()
        .map_err(|error| format!("Mobile vault not accessible: {error}"))?;
    if real.parent() != Some(real_base.as_path()) {
        return Err("Mobile vault resolves outside its base".to_string());
    }
    Ok(real)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_root(tag: &str) -> PathBuf {
        let root = std::env::temp_dir().join(format!(
            "amby-mobile-vault-{tag}-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        std::fs::create_dir_all(&root).expect("temp root");
        root
    }

    #[test]
    fn creates_the_vault_when_missing() {
        let root = temp_root("create");
        let base = root.join("vaults");
        let vault = ensure_mobile_vault(&base).expect("created");
        assert!(vault.is_dir());
        assert_eq!(vault.file_name().and_then(|n| n.to_str()), Some("Amby"));
        assert!(vault.starts_with(base.canonicalize().expect("base")));
        std::fs::remove_dir_all(root).ok();
    }

    #[test]
    fn reuses_an_existing_vault_and_keeps_its_files() {
        let root = temp_root("reuse");
        let base = root.join("vaults");
        let first = ensure_mobile_vault(&base).expect("created");
        let note = first.join("Note.md");
        let bytes = b"\xEF\xBB\xBF# Keep\r\nbody\r\n";
        std::fs::write(&note, bytes).expect("write");
        let second = ensure_mobile_vault(&base).expect("reused");
        assert_eq!(first, second);
        assert_eq!(std::fs::read(&note).expect("read"), bytes);
        std::fs::remove_dir_all(root).ok();
    }

    #[test]
    fn refuses_a_file_at_the_vault_path_and_leaves_it_alone() {
        let root = temp_root("file");
        let base = root.join("vaults");
        std::fs::create_dir_all(&base).expect("base");
        let blocker = base.join("Amby");
        std::fs::write(&blocker, b"not a folder").expect("blocker");
        assert!(ensure_mobile_vault(&base).is_err());
        assert_eq!(std::fs::read(&blocker).expect("read"), b"not a folder");
        std::fs::remove_dir_all(root).ok();
    }

    #[cfg(unix)]
    #[test]
    fn refuses_a_symlinked_vault_and_does_not_follow_it() {
        let root = temp_root("link");
        let base = root.join("vaults");
        let outside = root.join("outside");
        std::fs::create_dir_all(&base).expect("base");
        std::fs::create_dir_all(&outside).expect("outside");
        std::fs::write(outside.join("secret.md"), b"x").expect("secret");
        std::os::unix::fs::symlink(&outside, base.join("Amby")).expect("symlink");
        assert!(ensure_mobile_vault(&base).is_err());
        assert_eq!(std::fs::read_dir(&outside).expect("dir").count(), 1);
        std::fs::remove_dir_all(root).ok();
    }
}
