# Vault session map

Opening, switching and closing a vault, its watcher and session, the note windows and the first start.

**Vault**

- [load-vault.ts](load-vault.ts) — Opens, reloads, switches or closes the vault
- [use-vault-startup.ts](use-vault-startup.ts), [use-vault-session.ts](use-vault-session.ts), [use-session-persistence.ts](use-session-persistence.ts) — Start, session and its saving
- [use-vault-watcher.ts](use-vault-watcher.ts), [reconcile-open-documents.ts](reconcile-open-documents.ts) — Changes on disk and the open notes
- [use-vault-tree.ts](use-vault-tree.ts), [use-vault-link-graph.ts](use-vault-link-graph.ts) — Tree data and link graph. Backend answers are queued; a change made through `patchTree` or `setTreeItems` while one is pending makes the hook ask again
- [use-note-written-sync.ts](use-note-written-sync.ts), [adopt-written-note.ts](adopt-written-note.ts) — A note written by another window or by a program
- [use-leave-flush.ts](use-leave-flush.ts), [use-window-vault-events.ts](use-window-vault-events.ts) — Saving before the window hides, a switch made in another window
- [unreadable-folders.ts](unreadable-folders.ts) — Notice about folders without access
- [start-screen.tsx](start-screen.tsx), [empty-state-header.tsx](empty-state-header.tsx), [vault-manager.tsx](vault-manager.tsx) — Start screen, its header, list of vaults

**Windows**

- [use-note-windows.ts](../windows/use-note-windows.ts), [vault-window-lifecycle.ts](../windows/vault-window-lifecycle.ts) — Separate note windows
- [compact-window.ts](../windows/compact-window.ts), [use-compact-window.ts](../windows/use-compact-window.ts), [use-window-glass.ts](../windows/use-window-glass.ts) — Compact window, window material
- [use-cli-open-requests.ts](../windows/use-cli-open-requests.ts), [use-open-workspace-settings.ts](../windows/use-open-workspace-settings.ts) — Requests from the command line, settings from a note window

**First start**

- [welcome-wizard.tsx](../welcome/welcome-wizard.tsx), [use-vault-sync-offer.ts](../welcome/use-vault-sync-offer.ts) — Welcome wizard, offer to sync the vault
