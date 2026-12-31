use amby_core::icons_favorites::{self, IconsError, IconsFavorites};

use crate::lock_util::LockExt;
use crate::storage_error::StorageError;
use crate::vault_context::VaultContext;

fn with_vault<T>(
    context: &VaultContext,
    expected_generation: u64,
    operation: impl FnOnce(&std::path::Path) -> Result<T, IconsError>,
) -> Result<T, StorageError> {
    let _guard = context.mutation_gate.lock_or_recover();
    with_vault_locked(context, expected_generation, operation)
}

fn with_vault_locked<T>(
    context: &VaultContext,
    expected_generation: u64,
    operation: impl FnOnce(&std::path::Path) -> Result<T, IconsError>,
) -> Result<T, StorageError> {
    if context.generation().ok() != Some(expected_generation) {
        return Err("vaultGenerationConflict".into());
    }
    let root = context.root().map_err(|_| "vaultUnavailable")?;
    amby_core::structural::ensure_clean_for_text_edit(&root)?;
    operation(&root).map_err(|error| {
        tracing::error!(event = "icons_favorites_command_failed", %error);
        error.into()
    })
}

#[tauri::command]
#[specta::specta]
pub async fn load_icons_favorites(
    app: tauri::AppHandle,
    expected_generation: u64,
) -> Result<IconsFavorites, StorageError> {
    super::blocking_storage(move || {
        use tauri::Manager;
        let context = app.state::<VaultContext>();
        with_vault(&context, expected_generation, icons_favorites::load)
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn set_vault_icon(
    app: tauri::AppHandle,
    id: String,
    icon: String,
    expected_generation: u64,
) -> Result<(), StorageError> {
    super::mutation_queue::vault_mutation_storage(app, move |app, _gen, _gate| {
        use tauri::Manager;
        let context = app.state::<VaultContext>();
        with_vault_locked(&context, expected_generation, |root| {
            icons_favorites::set_icon(root, &id, &icon)
        })
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn set_vault_favorite(
    app: tauri::AppHandle,
    id: String,
    favorited: bool,
    expected_generation: u64,
) -> Result<(), StorageError> {
    super::mutation_queue::vault_mutation_storage(app, move |app, _gen, _gate| {
        use tauri::Manager;
        let context = app.state::<VaultContext>();
        with_vault_locked(&context, expected_generation, |root| {
            icons_favorites::set_favorite(root, &id, favorited)
        })
    })
    .await
}

/// Save the renderer's device-local session while preserving unknown values.
#[tauri::command]
#[specta::specta]
pub async fn write_vault_session(
    app: tauri::AppHandle,
    contents: String,
    expected_generation: Option<u64>,
) -> Result<(), StorageError> {
    let generation = expected_generation.ok_or("vaultGenerationConflict")?;
    super::mutation_queue::vault_mutation_storage(app, move |app, _gen, _gate| {
        use tauri::Manager;
        let context = app.state::<VaultContext>();
        with_vault_locked(&context, generation, |root| {
            icons_favorites::write_session(root, &contents)
        })
    })
    .await
}
