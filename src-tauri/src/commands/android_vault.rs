//! Native tree selection for a new workspace. No renderer-supplied paths.
use crate::storage_error::{StorageError, StorageErrorCode};

#[cfg(target_os = "android")]
struct Picker(tauri::plugin::PluginHandle<tauri::Wry>);

#[cfg(target_os = "android")]
pub fn plugin() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    use tauri::Manager;
    tauri::plugin::Builder::new("vault-folder")
        .setup(|app, api| {
            app.manage(Picker(api.register_android_plugin(
                "local.amby.spike",
                "VaultFolderPlugin",
            )?));
            Ok(())
        })
        .build()
}

#[cfg(target_os = "android")]
#[derive(serde::Deserialize)]
#[serde(tag = "status", rename_all = "camelCase")]
enum Selection {
    Picked {
        root: std::path::PathBuf,
        relative: String,
    },
    Cancel,
    Denied,
    Unsupported,
    Unavailable,
}

#[cfg(target_os = "android")]
#[derive(serde::Deserialize)]
struct Access {
    #[serde(default)]
    granted: bool,
}

#[tauri::command]
#[specta::specta]
pub async fn android_vault_access(
    app: tauri::AppHandle,
    request: bool,
) -> Result<bool, StorageError> {
    #[cfg(target_os = "android")]
    {
        use tauri::Manager;
        let command = if request {
            "requestAccess"
        } else {
            "checkAccess"
        };
        app.state::<Picker>()
            .0
            .run_mobile_plugin_async::<Access>(command, serde_json::json!({}))
            .await
            .map(|response| response.granted)
            .map_err(|e| StorageError::from(e.to_string()))
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, request);
        Ok(false)
    }
}

// The recent list is renderer-writable. Require a separate private receipt for
// the exact canonical path handed out by the system picker on this installation.
#[cfg(any(test, target_os = "android"))]
fn receipt(home: &std::path::Path, folder: &std::path::Path) -> std::path::PathBuf {
    use sha2::{Digest, Sha256};
    let hash = Sha256::digest(folder.as_os_str().as_encoded_bytes());
    home.join("android-vaults-v1").join(format!("{hash:x}"))
}

#[cfg(target_os = "android")]
pub(super) fn check_shared_folder(
    app: &tauri::AppHandle,
    folder: &std::path::Path,
) -> Result<(), String> {
    use tauri::Manager;
    if !folder.starts_with("/storage") {
        return Ok(());
    }
    // Android can still show app-owned files after revocation. A partial view
    // must never become the input of indexing, migration or sync.
    let access = app
        .state::<Picker>()
        .0
        .run_mobile_plugin::<Access>("checkAccess", serde_json::json!({}))
        .map_err(|e| e.to_string())?;
    if !access.granted || !receipt(&crate::app_data::app_root(app)?, folder).is_file() {
        return Err(crate::path_grants::ERR_PATH_NOT_GRANTED.to_owned());
    }
    Ok(())
}

#[tauri::command]
#[specta::specta]
pub async fn pick_android_vault(app: tauri::AppHandle) -> Result<Option<String>, StorageError> {
    #[cfg(target_os = "android")]
    {
        use tauri::Manager;
        let selection = app
            .state::<Picker>()
            .0
            .run_mobile_plugin_async::<Selection>("pickFolder", serde_json::json!({}))
            .await
            .map_err(|e| StorageError::from(e.to_string()))?;
        match selection {
            Selection::Cancel => Ok(None),
            Selection::Denied => Err(StorageError::new(
                StorageErrorCode::PermissionDenied,
                "Folder access denied",
            )),
            Selection::Unsupported => Err(StorageError::new(
                StorageErrorCode::NotFound,
                "Requires Android 11",
            )),
            Selection::Unavailable => Err(StorageError::new(
                StorageErrorCode::InvalidPath,
                "Unavailable volume",
            )),
            Selection::Picked { root, relative } => {
                let folder = empty_folder(&root, &relative)?;
                let path = folder.to_str().ok_or("Invalid folder encoding")?.to_owned();
                let home = crate::app_data::app_root(&app)?;
                let proof = receipt(&home, &folder);
                std::fs::create_dir_all(home.join("android-vaults-v1"))
                    .map_err(|e| StorageError::from_io(&e))?;
                amby_core::atomic_fs::atomic_write_bytes(&proof, b"1")?;
                app.state::<crate::path_grants::PathGrants>()
                    .grant_empty_folder(&folder);
                Ok(Some(path))
            }
        }
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Err(StorageError::new(
            StorageErrorCode::NotFound,
            "Android only",
        ))
    }
}

#[cfg(any(test, target_os = "android"))]
fn empty_folder(
    root: &std::path::Path,
    relative: &str,
) -> Result<std::path::PathBuf, StorageError> {
    let invalid = || StorageError::new(StorageErrorCode::InvalidPath, "Invalid tree selection");
    if !root.is_absolute()
        || relative.contains('\\')
        || relative
            .split('/')
            .any(|part| matches!(part, "" | "." | "..") || part.eq_ignore_ascii_case(".amby"))
        || relative
            .split('/')
            .next()
            .is_some_and(|part| part.eq_ignore_ascii_case("Android"))
    {
        return Err(invalid());
    }
    let root = root.canonicalize().map_err(|e| StorageError::from_io(&e))?;
    let folder = root.join(relative);
    if folder
        .canonicalize()
        .map_err(|e| StorageError::from_io(&e))?
        != folder
    {
        return Err(invalid());
    }
    let mut entries = folder.read_dir().map_err(|e| StorageError::from_io(&e))?;
    if entries
        .next()
        .transpose()
        .map_err(|e| StorageError::from_io(&e))?
        .is_some()
    {
        return Err(StorageError::new(
            StorageErrorCode::AlreadyExists,
            "Folder is not empty",
        ));
    }
    Ok(folder)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_empty_local_children_are_accepted_without_writes() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        let dir = root.join("Documents/New folder");
        std::fs::create_dir_all(&dir).unwrap();
        assert_eq!(
            empty_folder(root, "Documents/New folder").unwrap(),
            dir.canonicalize().unwrap()
        );
        assert_eq!(dir.read_dir().unwrap().count(), 0);
        for bad in [
            "",
            "/",
            "/tmp",
            "../other",
            "Documents/../Documents/New folder",
            "Android/data",
            ".amby/trash",
            "missing",
        ] {
            assert!(empty_folder(root, bad).is_err());
        }
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(&dir, root.join("link")).unwrap();
            assert!(empty_folder(root, "link").is_err());
        }
        assert_ne!(receipt(root, &dir), receipt(root, &root.join("Documents")));
        assert!(receipt(root, &dir).starts_with(root.join("android-vaults-v1")));
        let grants = crate::path_grants::PathGrants::default();
        grants.grant_empty_folder(&dir);
        assert!(grants.folder_granted(&dir));
        std::fs::write(dir.join(".hidden"), b"keep").unwrap();
        assert!(!grants.folder_granted(&dir));
        assert_eq!(
            empty_folder(root, "Documents/New folder").unwrap_err().code,
            StorageErrorCode::AlreadyExists
        );
        assert_eq!(std::fs::read(dir.join(".hidden")).unwrap(), b"keep");
        assert_eq!(dir.read_dir().unwrap().count(), 1);
    }
}
