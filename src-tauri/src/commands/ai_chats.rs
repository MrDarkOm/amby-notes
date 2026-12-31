use crate::ai::chats::{self, Chat, ChatEntry, LoadedChat};
use crate::ai::store_error::AiStoreError;
use crate::storage_error::{StorageError, StorageErrorCode};
use crate::vault_context::VaultContext;

#[tauri::command]
#[specta::specta]
pub async fn ai_search_consent(
    app: tauri::AppHandle,
    generation: u64,
    config: crate::ai::AiConfig,
) -> Result<String, StorageError> {
    super::blocking_storage(move || {
        use tauri::Manager;
        let context = app.state::<VaultContext>();
        let active = context.conn.lock().map_err(|_| unavailable())?;
        Ok(crate::ai::consent::status(active_root(&active, generation)?, &config)?.to_owned())
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn ai_set_search_consent(
    app: tauri::AppHandle,
    generation: u64,
    config: crate::ai::AiConfig,
    allowed: bool,
) -> Result<(), StorageError> {
    super::mutation_queue::vault_mutation(
        app,
        StorageError::from,
        |_| AiStoreError::VaultChanged.into(),
        move |app, _gen, _gate| {
            use tauri::Manager;
            let context = app.state::<VaultContext>();
            let active = context.conn.lock().map_err(|_| unavailable())?;
            Ok(crate::ai::consent::decide(
                active_root(&active, generation)?,
                &config,
                allowed,
            )?)
        },
    )
    .await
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
pub async fn ai_list_chats(
    app: tauri::AppHandle,
    generation: u64,
) -> Result<Vec<ChatEntry>, StorageError> {
    super::blocking_storage(move || {
        use tauri::Manager;
        let context = app.state::<VaultContext>();
        let active = context.conn.lock().map_err(|_| unavailable())?;
        Ok(chats::list(active_root(&active, generation)?)?)
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn ai_load_chat(
    app: tauri::AppHandle,
    generation: u64,
    id: String,
) -> Result<LoadedChat, StorageError> {
    super::blocking_storage(move || {
        use tauri::Manager;
        let context = app.state::<VaultContext>();
        let active = context.conn.lock().map_err(|_| unavailable())?;
        Ok(chats::load(active_root(&active, generation)?, &id)?)
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn ai_save_chat(
    app: tauri::AppHandle,
    generation: u64,
    chat: Chat,
    expected_revision: Option<String>,
) -> Result<String, StorageError> {
    super::mutation_queue::vault_mutation(
        app,
        StorageError::from,
        |_| AiStoreError::VaultChanged.into(),
        move |app, _gen, _gate| {
            use tauri::Manager;
            let context = app.state::<VaultContext>();
            let active = context.conn.lock().map_err(|_| unavailable())?;
            Ok(chats::save(
                active_root(&active, generation)?,
                &chat,
                expected_revision.as_deref(),
            )?)
        },
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn ai_trash_chat(
    app: tauri::AppHandle,
    generation: u64,
    id: String,
    expected_revision: String,
) -> Result<(), StorageError> {
    super::mutation_queue::vault_mutation(
        app,
        StorageError::from,
        |_| AiStoreError::VaultChanged.into(),
        move |app, _gen, _gate| {
            use tauri::Manager;
            let context = app.state::<VaultContext>();
            let active = context.conn.lock().map_err(|_| unavailable())?;
            Ok(chats::trash(
                active_root(&active, generation)?,
                &id,
                &expected_revision,
            )?)
        },
    )
    .await
}
