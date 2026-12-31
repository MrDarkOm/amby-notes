# Sync connect screen map

Where things are. How they work, the rules and the traps: [details](details/MAP.md).

"Synchronization" settings; sync is not a module. Plan:
[sync-plan.md](../../../../docs/sync-plan.md) (Р5, Р12, stage Э4). Account/vault sync. Back up real vaults first.

- **The section in the settings (status, devices, sign out)** — [sync-settings.tsx](sync-settings.tsx); the tab is shown by [settings-dialog.tsx](../settings-dialog.tsx)
- **Connect form (login / register / recover)** — [connect-wizard.tsx](connect-wizard.tsx)
- **Recovery code step (code, copy, save, type groups back)** — [recovery-code-step.tsx](recovery-code-step.tsx)
- **New password with strength** — [password-fields.tsx](password-fields.tsx), [use-password-verdict.ts](use-password-verdict.ts); the verdict comes from Rust
- **Sync of the open vault: switching on (new / existing space), status, answers to stops (Р8), conflicts, files that stay behind** — [sync-vault-panel.tsx](sync-vault-panel.tsx), parts in [sync-vault-parts.tsx](sync-vault-parts.tsx) (files kept local by rule, not a problem: [local-only.ts](local-only.ts)), the choice by notes for a conflict of a group of note properties (З69) in [sync-group-conflict.tsx](sync-group-conflict.tsx); events `sync-status-changed` from Rust
- **Conflicts and deletions made visible: the [centre](../notices/MAP.md), toast of a conflict, comparison of the two versions, cards in the notes (the [notices of a note](../note-notices/MAP.md)), warning about a note deleted on another computer (only if it was open)** — [sync-notices-host.tsx](sync-notices-host.tsx) (mounted in [workspace.tsx](../workspace.tsx)), [sync-compare-dialog.tsx](sync-compare-dialog.tsx) and [compare/block-compare.ts](compare/block-compare.ts), [use-sync-notices-store.ts](use-sync-notices-store.ts), [restore-remote-deleted.ts](restore-remote-deleted.ts); events `sync-remote-deleted` (vault and paths; other vault: ignored), `sync-merged`
- **Commands, error texts, recovery file** — [src/lib/sync/](../../../lib/sync/): `sync-port.ts`, `sync-errors.ts`, `recovery-file.ts`
- **Rust side** — [src-tauri/src/sync/](../../../../src-tauri/src/sync/mod.rs), [commands/sync.rs](../../../../src-tauri/src/commands/sync.rs)
- **Test double of the port** — [fake-sync-port.ts](fake-sync-port.ts) (tests only)

- **Password and names** — [change-password.tsx](change-password.tsx), [rename-identity.tsx](rename-identity.tsx), [disconnect-others.tsx](disconnect-others.tsx)
- **Server address check** — [use-sync-server-check.ts](use-sync-server-check.ts)
- **Storages, plan and limits** — [account-storage.tsx](account-storage.tsx), [limit-notices.ts](limit-notices.ts), [subscription-offer.tsx](subscription-offer.tsx)
- **Result of a choice in a conflict** — [conflict-outcome.ts](conflict-outcome.ts); conflicts of Amby's own data: [app-data-conflict.ts](app-data-conflict.ts)
- **Comparison loaded on demand** — [lazy-sync-compare-dialog.tsx](lazy-sync-compare-dialog.tsx)
- **Note back from the archive** — [restore-archived-note.ts](restore-archived-note.ts)
- **Damaged secure storage** — [reset-secure-storage.tsx](reset-secure-storage.tsx)
- **Dock** — [use-refresh-sync.ts](use-refresh-sync.ts), [sync-inactive-menu.tsx](sync-inactive-menu.tsx), [sync-inactive.ts](sync-inactive.ts), [sync-action-icons.ts](sync-action-icons.ts), number on the bell: [use-notices-dock-summary.ts](use-notices-dock-summary.ts)
- **Failed subscription to the status** — [listen-failure.ts](listen-failure.ts)
- **Test helpers** — [dock-button.ts](dock-button.ts), [dock-test-harness.tsx](dock-test-harness.tsx)
