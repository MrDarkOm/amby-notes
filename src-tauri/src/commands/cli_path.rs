//! Settings → General: put the bundled `amby` command on PATH and take it off (`crate::cli_path`).
//! The commands take no input: every path comes from the running app and the person's home.

use std::path::PathBuf;

use crate::cli_path::{self, CliPathError, CliPathStatus};

async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, CliPathError> + Send + 'static,
) -> Result<T, CliPathError> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|_| CliPathError::Failed)?
}

#[derive(serde::Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct CliPathSettingsStatus {
    pub isolated_profile: bool,
    pub status: Option<CliPathStatus>,
}

#[tauri::command]
#[specta::specta]
pub async fn cli_path_status(app: tauri::AppHandle) -> Result<CliPathSettingsStatus, CliPathError> {
    blocking(move || {
        let (_, isolated_profile) =
            crate::app_data::app_root_with_isolation(&app).map_err(|_| CliPathError::Failed)?;
        let status = (!isolated_profile).then(|| {
            #[cfg(unix)]
            return cli_path::status(&cli_path::UnixEnv::current());
            #[cfg(windows)]
            return cli_path::status();
        });
        Ok(CliPathSettingsStatus {
            isolated_profile,
            status,
        })
    })
    .await
}

fn run_change<T>(
    profile: Result<(PathBuf, bool), String>,
    work: impl FnOnce() -> Result<T, CliPathError>,
) -> Result<T, CliPathError> {
    if profile.map_err(|_| CliPathError::Failed)?.1 {
        return Err(CliPathError::IsolatedProfile);
    }
    work()
}

#[tauri::command]
#[specta::specta]
pub async fn cli_path_install(app: tauri::AppHandle) -> Result<CliPathStatus, CliPathError> {
    blocking(move || {
        run_change(crate::app_data::app_root_with_isolation(&app), || {
            #[cfg(unix)]
            return cli_path::install(&cli_path::UnixEnv::current());
            #[cfg(windows)]
            return cli_path::install();
        })
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn cli_path_remove(app: tauri::AppHandle) -> Result<CliPathStatus, CliPathError> {
    blocking(move || {
        run_change(crate::app_data::app_root_with_isolation(&app), || {
            #[cfg(unix)]
            return cli_path::remove(&cli_path::UnixEnv::current());
            #[cfg(windows)]
            return cli_path::remove();
        })
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;

    #[test]
    fn path_changes_only_run_for_the_normal_profile() {
        let root = std::env::temp_dir();
        let calls = Cell::new(0);
        let change = || {
            calls.set(calls.get() + 1);
            Ok(())
        };

        assert_eq!(
            run_change(Ok((root.clone(), true)), change),
            Err(CliPathError::IsolatedProfile)
        );
        assert_eq!(calls.get(), 0);
        assert_eq!(
            run_change(Err("root unavailable".into()), change),
            Err(CliPathError::Failed)
        );
        assert_eq!(calls.get(), 0);
        assert_eq!(run_change(Ok((root, false)), change), Ok(()));
        assert_eq!(calls.get(), 1);
    }
}
