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
pub fn load_icons_favorites(
    context: tauri::State<VaultContext>,
    expected_generation: u64,
) -> Result<IconsFavorites, StorageError> {
    with_vault(&context, expected_generation, icons_favorites::load)
}

#[tauri::command]
#[specta::specta]
pub fn set_vault_icon(
    context: tauri::State<VaultContext>,
    id: String,
    icon: String,
    expected_generation: u64,
) -> Result<(), StorageError> {
    with_vault(&context, expected_generation, |root| {
        icons_favorites::set_icon(root, &id, &icon)
    })
}

#[tauri::command]
#[specta::specta]
pub fn set_vault_favorite(
    context: tauri::State<VaultContext>,
    id: String,
    favorited: bool,
    expected_generation: u64,
) -> Result<(), StorageError> {
    with_vault(&context, expected_generation, |root| {
        icons_favorites::set_favorite(root, &id, favorited)
    })
}

/// Save the renderer's device-local session while preserving unknown values.
#[tauri::command]
#[specta::specta]
pub fn write_vault_session(
    context: tauri::State<VaultContext>,
    contents: String,
    expected_generation: Option<u64>,
) -> Result<(), StorageError> {
    let generation = expected_generation.ok_or("vaultGenerationConflict")?;
    with_vault(&context, generation, |root| {
        icons_favorites::write_session(root, &contents)
    })
}
