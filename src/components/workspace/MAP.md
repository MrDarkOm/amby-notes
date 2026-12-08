# Workspace map

Owns workspace UI and state. [workspace.tsx](workspace.tsx) is the public facade;
[workspace-orchestration.tsx](workspace-orchestration.tsx) composes the focused
hooks and surfaces (pane renderers, layouts, dock, splits: [orchestration/](orchestration/)). Extend the owner below instead of adding parallel state.

| Concern                                | Owners / next route                                                                                                                                                                                                                                                                                          |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Documents, buffers, dirty state        | [use-doc-store.ts](use-doc-store.ts), [document-buffer-lifecycle.ts](document-buffer-lifecycle.ts)                                                                                                                                                                                                           |
| Tabs, split panes and navigation       | [use-tabs-store.ts](use-tabs-store.ts), [use-tab-actions.ts](use-tab-actions.ts), [tab-target.ts](tab-target.ts), [header-tabs.tsx](header-tabs.tsx), [split-tree.ts](split-tree.ts), [pane-tab-bar.tsx](pane-tab-bar.tsx), [pane-dnd.ts](pane-dnd.ts)                                                       |
| Vault and tree data                    | [use-vault-store.ts](use-vault-store.ts), [use-vault-data.ts](use-vault-data.ts), [vault/use-vault-session.ts](vault/use-vault-session.ts), [vault/start-screen.tsx](vault/start-screen.tsx), [vault/vault-manager.tsx](vault/vault-manager.tsx), [workspace-picker.tsx](workspace-picker.tsx)               |
| View preferences and settings          | [use-view-state-store.ts](use-view-state-store.ts), [use-settings-store.ts](use-settings-store.ts), [app-config.ts](app-config.ts)                                                                                                                                                                           |
| Layout and panels                      | [workspace-layout.tsx](workspace-layout.tsx), [workspace-shell.tsx](workspace-shell.tsx), [panel-host.tsx](panel-host.tsx), [panel-registry.tsx](panel-registry.tsx), [panels/](panels/), [history](history/history-preview.tsx)                                                                             |
| Tree rendering, keyboard, drag/drop    | [tree/sidebar-tree.tsx](tree/sidebar-tree.tsx), [tree/use-tree-keyboard.ts](tree/use-tree-keyboard.ts), [tree/use-tree-dnd.ts](tree/use-tree-dnd.ts), [tree/use-tree-file-drop.ts](tree/use-tree-file-drop.ts) (files dropped from the system; Rust `commands/import_files.rs`)                              |
| Tree patches, refresh by path, archive | [tree-patch.ts](tree-patch.ts), `patchTree`/`refreshTreePaths` in [use-vault-data.ts](use-vault-data.ts), [use-archive-tree-refresh.ts](use-archive-tree-refresh.ts) (`refreshTree` is the full reload)                                                                                                      |
| Folder cards/counts/icons              | [folder-view.tsx](folder-view.tsx), [folder-view-utils.ts](folder-view-utils.ts), [icon-values.ts](icon-values.ts), [icon-value.tsx](icon-value.tsx)                                                                                                                                                         |
| Open/create/rename/move/delete         | [file-actions/](file-actions/), [workspace-mutations.ts](workspace-mutations.ts); [use-file-actions.ts](use-file-actions.ts) composes hooks; «Вернуть» of rename/move/merge: [undo-operation.ts](file-actions/undo-operation.ts)                                                                             |
| Save/conflict/recovery lifecycle       | [autosave map](autosave/MAP.md)                                                                                                                                                                                                                                                                              |
| Page header and floating bar           | [page-chrome](page-chrome/MAP.md): `page-header-bar.tsx` (back/forward, breadcrumb, focus, "⋯"), `page-floating-bar.tsx` (change, words, undo/redo, lock, settings), `page-menu.tsx`, `page-chrome-types.ts`; worn by the note ([editor map](editor/MAP.md)), the graph and plugins (via `@amby/plugin-api`) |
| Notices of a note (strip and cards)    | [note-notices/](note-notices/MAP.md): `note-notices.tsx` (strip behind the bottom bar), `use-note-notices-store.ts`; worn by [document-editor.tsx](editor/document-editor.tsx); level look: [notices/](notices/notice-level.tsx)                                                                             |
| Document editor and layers             | [editor map](editor/MAP.md), [use-layers.ts](use-layers.ts)                                                                                                                                                                                                                                                  |
| Canvas / Excalidraw                    | [canvas map](canvas/MAP.md), [sketch map](sketch/MAP.md), [orchestration/](orchestration/)                                                                                                                                                                                                                   |
| Databases                              | [database map](database/MAP.md)                                                                                                                                                                                                                                                                              |
| Creative workshop (amby.creative)      | External plugin repo `MrDarkOm/AmbyNotes-CreativeWorkshop` (loaded via [modules](../../lib/modules/MAP.md))                                                                                                                                                                                                  |
| Search, tags, wiki navigation, graph   | [search](search-modal.tsx), [sidebar](sidebar-search.tsx), [quick](quick-open-modal.tsx), [scope](search-scope.ts), [anim](spotlight-motion.ts), [new](spotlight-create-actions.ts), [wiki](wiki-links.ts), [tags](tags/tag-focus-store.ts), [graph](graph-tab-view.tsx), [graph/](graph/graph-settings.ts)  |
| Settings UI                            | [settings-dialog.tsx](settings-dialog.tsx), [settings/](settings/), [Plugins](settings/settings-plugins.tsx), [settings-navigation.ts](settings-navigation.ts), [windows/settings-window-vault.ts](windows/settings-window-vault.ts) (vault generation and switching, IPC-11)                                |
| Separate note windows                  | [windows/use-note-windows.ts](windows/use-note-windows.ts), [windows/vault-window-lifecycle.ts](windows/vault-window-lifecycle.ts)                                                                                                                                                                           |
| Sync settings and connect screen       | [sync map](sync/MAP.md)                                                                                                                                                                                                                                                                                      |
| Optional feature registration/profiles | [module host map](../../lib/modules/MAP.md), [modules/](modules/), feature `*-module.tsx` files                                                                                                                                                                                                              |

Favorites: [favorites/](favorites/favorites-module.tsx). Templates and daily notes: [note-modules/](note-modules/), [use-note-module-actions.ts](file-actions/use-note-module-actions.ts).

Crash isolation: [surface-error-boundary.tsx](surface-error-boundary.tsx) (in `panel-host.tsx`, `SurfaceSuspense`).

AI provider definitions and versioned connection domain: [providers.ts](ai/providers.ts), [connections.ts](ai/connections.ts); [connections-manager.tsx](ai/connections-manager.tsx) owns connection editing, catalog choices and the shared CLI-method card (Codex, Claude Code: status, install, sign-in; `cliProviderId` maps a method to its wire provider).

AI conversations: [ai-panel.tsx](ai-panel.tsx) composes the panel;
[ai/](ai/) owns the conversation store, context budget, history list, safe
Markdown and the calm-document views ([message-view.tsx](ai/message-view.tsx),
[composer.tsx](ai/composer.tsx), [model-picker.tsx](ai/model-picker.tsx),
[provider-icon.tsx](ai/provider-icon.tsx), [empty-chat.tsx](ai/empty-chat.tsx)). Proposal cards: [proposal-cards.tsx](ai/proposal-cards.tsx). The [storage boundary](../../lib/storage/MAP.md) persists chats and
consent; Rust owns the read-only tool loop and vault authorization.

Archive: [archive-panel.tsx](panels/archive-panel.tsx) lists `.amby/archive/` (`listArchive`, К6), owns actions and errors;
[archive-model.ts](panels/archive-model.ts): labels, local-calendar grouping. [archive-preview.tsx](panels/archive-preview.tsx): read-only preview through storage, drops stale results.

Panel sections: [store](panels/panel-sections-store.ts), [drag](panels/panel-section-frame.tsx), [setup](panels/panel-settings-view.tsx).

Interface help: [help-modal.tsx](help-modal.tsx) composes the modal map;
[help-targets.ts](help-targets.ts) registers action anchors,
[use-help-targets.ts](use-help-targets.ts) measures visible controls of the active pane,
[help-overlay-layout.ts](help-overlay-layout.ts) owns clipping and leaders, and
[help-shortcuts.tsx](help-shortcuts.tsx) reads configured bindings. Anchors are `data-help-target`;
visuals live in [app.css](../../themes/app.css).

A tab's history is a list of ids: notes, `__graph__` (`GRAPH_TAB_FILE_ID`) and plugin virtual tabs such as `creative:<projectId>` or
`creative:<projectId>#<sectionId>` (resolved by the plugin's `tabKinds` contribution). A step within a page, such as a workshop section, goes through `openItem(target, false, { inPlace: true })`
so it never jumps to another tab; Back and Forward need no file for the graph or a workshop page.
Link graph: [lazy store](use-link-graph-store.ts).
Dialogs: [store](use-overlays-store.ts), shown by [workspace-overlays.tsx](orchestration/workspace-overlays.tsx). Tab strips read the unsaved mark themselves ([connected-tab-bars.tsx](orchestration/connected-tab-bars.tsx)). The root takes the active document through [use-active-document.ts](orchestration/use-active-document.ts) (identity, path, default layer; never the text), and the pane renderers read buffers from the doc store when they run, not from a prop.

`prefs.files.folderClickToggles` makes folder activation expand only.
Folder selection opens a `folder` tab; derive content from the `TreeItem` tree. Icons share `EmojiPickerPanel`, `IconValue` and view-state overrides.
The root `sidebar-tree.tsx`, `document-editor.tsx`, `canvas-editor.tsx` and
`sketch-editor.tsx` are compatibility entry points; follow their re-exports.

[Vault settings](app-config.ts) seed new vaults from the welcome preference.
See [storage](../../lib/storage/MAP.md) and [tests](../../../tests/MAP.md).

Backup recovery: [map](backup/MAP.md). Notification centre: [map](notices/MAP.md).
