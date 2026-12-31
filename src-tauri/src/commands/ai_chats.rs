use crate::ai::chats::{self, Chat, ChatEntry, LoadedChat};
use crate::ai::store_error::AiStoreError;
use crate::storage_error::{StorageError, StorageErrorCode};
use crate::vault_context::VaultContext;

#[tauri::command]
#[specta::specta]
pub fn ai_search_consent(
    context: tauri::State<'_, VaultContext>,
    generation: u64,
    config: crate::ai::AiConfig,
) -> Result<String, StorageError> {
    let active = context.conn.lock().map_err(|_| unavailable())?;
    Ok(crate::ai::consent::status(active_root(&active, generation)?, &config)?.to_owned())
}

#[tauri::command]
#[specta::specta]
pub fn ai_set_search_consent(
    context: tauri::State<'_, VaultContext>,
    generation: u64,
    config: crate::ai::AiConfig,
    allowed: bool,
) -> Result<(), StorageError> {
    let _gate = context.mutation_gate.lock().map_err(|_| unavailable())?;
    let active = context.conn.lock().map_err(|_| unavailable())?;
    Ok(crate::ai::consent::decide(
        active_root(&active, generation)?,
        &config,
        allowed,
    )?)
}

fn unavailable() -> StorageError {
    StorageError::new(StorageErrorCode::Failed, "Vault unavailable")
}

fn active_root(
    active: &Option<crate::vault_context::ActiveVault>,
    generation: u64,
) -> Result<&std::path::Path, AiStoreError> {
    let active = active.as_ref().ok_or(AiStoreError::VaultChanged)?;
    if active.generation != generation {
        return Err(AiStoreError::VaultChanged);
    }
    Ok(&active.root)
}

#[tauri::command]
#[specta::specta]
pub fn ai_list_chats(
    context: tauri::State<'_, VaultContext>,
    generation: u64,
) -> Result<Vec<ChatEntry>, StorageError> {
    let active = context.conn.lock().map_err(|_| unavailable())?;
    Ok(chats::list(active_root(&active, generation)?)?)
}

#[tauri::command]
#[specta::specta]
pub fn ai_load_chat(
    context: tauri::State<'_, VaultContext>,
    generation: u64,
    id: String,
) -> Result<LoadedChat, StorageError> {
    let active = context.conn.lock().map_err(|_| unavailable())?;
    Ok(chats::load(active_root(&active, generation)?, &id)?)
}

#[tauri::command]
#[specta::specta]
pub fn ai_save_chat(
    context: tauri::State<'_, VaultContext>,
    generation: u64,
    chat: Chat,
    expected_revision: Option<String>,
) -> Result<String, StorageError> {
    let _gate = context.mutation_gate.lock().map_err(|_| unavailable())?;
    let active = context.conn.lock().map_err(|_| unavailable())?;
    Ok(chats::save(
        active_root(&active, generation)?,
        &chat,
        expected_revision.as_deref(),
    )?)
}

#[tauri::command]
#[specta::specta]
pub fn ai_trash_chat(
    context: tauri::State<'_, VaultContext>,
    generation: u64,
    id: String,
    expected_revision: String,
) -> Result<(), StorageError> {
    let _gate = context.mutation_gate.lock().map_err(|_| unavailable())?;
    let active = context.conn.lock().map_err(|_| unavailable())?;
    Ok(chats::trash(
        active_root(&active, generation)?,
        &id,
        &expected_revision,
    )?)
}
