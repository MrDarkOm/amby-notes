//! Settings → General: connect the open vault to Claude Code, Codex or Cursor (`crate::mcp_clients`).
//! The vault comes from the window but must be the vault the app has open.

use std::path::PathBuf;

use tauri::Manager;

use crate::mcp_clients::{self, McpClient, McpClientError, McpClientStatus};
use crate::vault_context::VaultContext;

async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, McpClientError> + Send + 'static,
) -> Result<T, McpClientError> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|_| McpClientError::Failed)?
}

fn open_vault(context: &VaultContext, vault: &str) -> Result<PathBuf, McpClientError> {
    let active = context.conn.lock().map_err(|_| McpClientError::Failed)?;
    let root = active
        .as_ref()
        .map(|active| active.root.clone())
        .ok_or(McpClientError::NoVault)?;
    let asked = std::fs::canonicalize(vault).map_err(|_| McpClientError::NoVault)?;
    if asked != root {
        return Err(McpClientError::NoVault);
    }
    Ok(root)
}

#[tauri::command]
#[specta::specta]
pub async fn mcp_clients_status() -> Result<Vec<McpClientStatus>, McpClientError> {
    blocking(|| Ok(mcp_clients::CLIENTS.map(mcp_clients::status).to_vec())).await
}

fn run_change<T>(
    profile: Result<(PathBuf, bool), String>,
    work: impl FnOnce() -> Result<T, McpClientError>,
) -> Result<T, McpClientError> {
    if profile.map_err(|_| McpClientError::Failed)?.1 {
        return Err(McpClientError::IsolatedProfile);
    }
    work()
}

#[tauri::command]
#[specta::specta]
pub async fn mcp_client_connect(
    app: tauri::AppHandle,
    client: McpClient,
    vault: String,
    write: bool,
) -> Result<McpClientStatus, McpClientError> {
    blocking(move || {
        run_change(crate::app_data::app_root_with_isolation(&app), || {
            let root = open_vault(&app.state::<VaultContext>(), &vault)?;
            let (cli, prefix) = mcp_clients::bundled_cli().ok_or(McpClientError::NoCli)?;
            let launch =
                mcp_clients::launch(&cli, &prefix, &crate::system_open::plain_path(&root), write);
            mcp_clients::connect(client, &launch)
        })
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn mcp_client_disconnect(
    app: tauri::AppHandle,
    client: McpClient,
) -> Result<McpClientStatus, McpClientError> {
    blocking(move || {
        run_change(crate::app_data::app_root_with_isolation(&app), || {
            mcp_clients::disconnect(client)
        })
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;

    #[test]
    fn mcp_changes_only_run_for_the_normal_profile() {
        let root = std::env::temp_dir();
        let calls = Cell::new(0);
        let change = || {
            calls.set(calls.get() + 1);
            Ok(())
        };
        for _ in mcp_clients::CLIENTS {
            assert_eq!(
                run_change(Ok((root.clone(), true)), change),
                Err(McpClientError::IsolatedProfile)
            );
        }
        assert_eq!(calls.get(), 0);
        assert_eq!(
            run_change(Err("root unavailable".into()), change),
            Err(McpClientError::Failed)
        );
        assert_eq!(calls.get(), 0);
        assert_eq!(run_change(Ok((root, false)), change), Ok(()));
        assert_eq!(calls.get(), 1);
    }
}
