//! Shared FIFO ordering and invocation-generation guard for every vault-mutating command.
//!
//! All vault mutations share a single FIFO queue key inside [`crate::commands::notes::write_sequencer`]
//! (so ticket-vs-ticket deadlocks are impossible and `start_over`'s `has_pending()` sees every
//! queued mutation). Lock order is strictly:
//! `WriteTicket` (FIFO turn) -> `VaultContext::mutation_gate` -> `VaultContext::conn` / file locks.

use std::future::Future;

use tauri::Manager;

use crate::commands::notes::{write_sequencer, WriteSequencer};
use crate::database::model::DatabaseError;
use crate::lock_util::LockExt;
use crate::project::model::ProjectError;
use crate::storage_error::StorageError;
use crate::vault_context::{NoVaultOpen, VaultContext};

/// Single global FIFO queue key shared by every vault-mutating command and vault lifecycle
/// transition (`load_vault`, ID migrations, watcher start/stop, and all writes).
pub(crate) const VAULT_MUTATION_KEY: &str = "vault-mutation";

/// Why a vault-scoped mutation was refused before running its body.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum VaultMutationRefusal {
    /// No vault was open when the command was invoked.
    NoVaultOpen,
    /// The active vault changed (switched or closed) between invocation and execution.
    StaleGeneration { expected: u64, actual: Option<u64> },
}

/// Core testable entry point for vault-scoped mutations.
///
/// Captures the active vault generation lock-free and takes a global FIFO ticket synchronously
/// at invocation time (before any `.await` or `spawn_blocking`). On the blocking pool it waits
/// for its FIFO turn, acquires `VaultContext::mutation_gate`, re-verifies the active vault
/// generation under the gate, and refuses with `on_refusal` if the vault switched or closed.
pub(crate) fn run_vault_mutation_with<C, T, E>(
    sequencer: &'static WriteSequencer,
    context_owner: C,
    get_context: impl Fn(&C) -> &VaultContext + Send + 'static,
    on_join_error: impl FnOnce(String) -> E + Send + 'static,
    on_refusal: impl FnOnce(VaultMutationRefusal) -> E + Send + 'static,
    work: impl for<'a> FnOnce(&'a C, u64, std::sync::MutexGuard<'a, ()>) -> Result<T, E>
        + Send
        + 'static,
) -> impl Future<Output = Result<T, E>> + Send
where
    C: Send + 'static,
    T: Send + 'static,
    E: Send + 'static,
{
    let captured = match get_context(&context_owner).generation_fast() {
        Some(expected_generation) => Ok((
            expected_generation,
            sequencer.ticket(VAULT_MUTATION_KEY.to_owned()),
            on_refusal,
        )),
        None => Err(on_refusal(VaultMutationRefusal::NoVaultOpen)),
    };

    async move {
        let (expected_generation, mut ticket, on_refusal) = captured?;
        tauri::async_runtime::spawn_blocking(move || {
            ticket.wait();
            let context = get_context(&context_owner);
            let gate = context.mutation_gate.lock_or_recover();
            let actual = context.generation_fast();
            if actual != Some(expected_generation) {
                return Err(on_refusal(VaultMutationRefusal::StaleGeneration {
                    expected: expected_generation,
                    actual,
                }));
            }
            work(&context_owner, expected_generation, gate)
        })
        .await
        .map_err(|error| on_join_error(error.to_string()))?
    }
}

/// Core testable entry point for vault-lifecycle commands (`load_vault`, ID migrations) that
/// participate in the same global FIFO order without requiring an already-open vault.
pub(crate) fn run_ordered_mutation_with<T, E>(
    sequencer: &'static WriteSequencer,
    on_join_error: impl FnOnce(String) -> E + Send + 'static,
    work: impl FnOnce() -> Result<T, E> + Send + 'static,
) -> impl Future<Output = Result<T, E>> + Send
where
    T: Send + 'static,
    E: Send + 'static,
{
    let mut ticket = sequencer.ticket(VAULT_MUTATION_KEY.to_owned());
    async move {
        tauri::async_runtime::spawn_blocking(move || {
            ticket.wait();
            work()
        })
        .await
        .map_err(|error| on_join_error(error.to_string()))?
    }
}

/// Shared vault mutation helper for Tauri commands with custom error types (`WriteNoteError`,
/// `WriteFileError`, `SyncError`, plugin/AI stale codes).
pub(crate) fn vault_mutation<T, E>(
    app: tauri::AppHandle,
    on_join_error: impl FnOnce(String) -> E + Send + 'static,
    on_refusal: impl FnOnce(VaultMutationRefusal) -> E + Send + 'static,
    work: impl for<'a> FnOnce(&'a tauri::AppHandle, u64, std::sync::MutexGuard<'a, ()>) -> Result<T, E>
        + Send
        + 'static,
) -> impl Future<Output = Result<T, E>> + Send
where
    T: Send + 'static,
    E: Send + 'static,
{
    run_vault_mutation_with(
        write_sequencer(),
        app,
        |handle| handle.state::<VaultContext>().inner(),
        on_join_error,
        on_refusal,
        work,
    )
}

/// Shared vault mutation helper for commands returning [`StorageError`].
pub(crate) fn vault_mutation_storage<T: Send + 'static>(
    app: tauri::AppHandle,
    work: impl for<'a> FnOnce(
            &'a tauri::AppHandle,
            u64,
            std::sync::MutexGuard<'a, ()>,
        ) -> Result<T, StorageError>
        + Send
        + 'static,
) -> impl Future<Output = Result<T, StorageError>> + Send {
    vault_mutation(
        app,
        StorageError::from,
        |refusal| match refusal {
            VaultMutationRefusal::NoVaultOpen => NoVaultOpen.into(),
            VaultMutationRefusal::StaleGeneration { .. } => "vaultGenerationConflict".into(),
        },
        work,
    )
}

/// Shared vault mutation helper for database commands returning [`DatabaseError`].
pub(crate) fn vault_mutation_db<T: Send + 'static>(
    app: tauri::AppHandle,
    fail_code: &'static str,
    work: impl for<'a> FnOnce(
            &'a tauri::AppHandle,
            u64,
            std::sync::MutexGuard<'a, ()>,
        ) -> Result<T, DatabaseError>
        + Send
        + 'static,
) -> impl Future<Output = Result<T, DatabaseError>> + Send {
    vault_mutation(
        app,
        move |detail| DatabaseError::failed(fail_code, detail),
        |refusal| match refusal {
            VaultMutationRefusal::NoVaultOpen
            | VaultMutationRefusal::StaleGeneration { actual: None, .. } => {
                DatabaseError::VaultNotOpen
            }
            VaultMutationRefusal::StaleGeneration {
                actual: Some(actual_generation),
                ..
            } => DatabaseError::VaultGenerationConflict { actual_generation },
        },
        work,
    )
}

/// Shared vault mutation helper for creative workshop commands returning [`ProjectError`].
pub(crate) fn vault_mutation_project<T: Send + 'static>(
    app: tauri::AppHandle,
    work: impl for<'a> FnOnce(
            &'a tauri::AppHandle,
            u64,
            std::sync::MutexGuard<'a, ()>,
        ) -> Result<T, ProjectError>
        + Send
        + 'static,
) -> impl Future<Output = Result<T, ProjectError>> + Send {
    vault_mutation(
        app,
        |detail| ProjectError::failed("projectCommandFailed", detail),
        |refusal| match refusal {
            VaultMutationRefusal::NoVaultOpen
            | VaultMutationRefusal::StaleGeneration { actual: None, .. } => {
                ProjectError::VaultNotOpen
            }
            VaultMutationRefusal::StaleGeneration {
                actual: Some(actual_generation),
                ..
            } => ProjectError::VaultGenerationConflict { actual_generation },
        },
        work,
    )
}

/// Shared ordered helper for vault lifecycle transitions (`load_vault`, ID migrations) that
/// must serialize in FIFO order with vault mutations without requiring an open vault.
pub(crate) fn ordered_mutation_storage<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, StorageError> + Send + 'static,
) -> impl Future<Output = Result<T, StorageError>> + Send {
    run_ordered_mutation_with(write_sequencer(), StorageError::from, work)
}
