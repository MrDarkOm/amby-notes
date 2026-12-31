# Workspace map

Owns workspace UI and state. [workspace.tsx](workspace.tsx) is the public facade;
[workspace-orchestration.tsx](workspace-orchestration.tsx) composes the focused
hooks and surfaces (pane renderers, layouts, dock, splits: [orchestration/](orchestration/)). Extend the owner below instead of adding parallel state.

Where things are. How they work, the rules and the traps: [details](details/MAP.md).

- **Documents, buffers, dirty state** — [use-doc-store.ts](use-doc-store.ts), [document-buffer-lifecycle.ts](document-buffer-lifecycle.ts)
- **Tabs, split panes and navigation** — [use-tabs-store.ts](use-tabs-store.ts), [use-tab-actions.ts](use-tab-actions.ts), [mounted-editors.ts](mounted-editors.ts) (which tabs have an editor; a tab action never unmounts one with unwritten text), [tab-target.ts](tab-target.ts), [header-tabs.tsx](header-tabs.tsx), [split-tree.ts](split-tree.ts), [pane-tab-bar.tsx](pane-tab-bar.tsx), [pane-dnd.ts](pane-dnd.ts)
- **Vault and tree data** — [use-vault-store.ts](use-vault-store.ts), [use-vault-data.ts](use-vault-data.ts), [session](vault/use-vault-session.ts), [start](vault/start-screen.tsx), [manager](vault/vault-manager.tsx), [workspace-picker.tsx](workspace-picker.tsx)
- **View preferences and settings** — [use-view-state-store.ts](use-view-state-store.ts), [use-settings-store.ts](use-settings-store.ts), [app-config.ts](app-config.ts)
- **Layout and panels** — [workspace-layout.tsx](workspace-layout.tsx), [panel-host.tsx](panel-host.tsx), [panel-registry.tsx](panel-registry.tsx), [panels/](panels/), [history](history/history-preview.tsx)
- **Tree rendering, keyboard, drag/drop** — [tree/sidebar-tree.tsx](tree/sidebar-tree.tsx), [tree/use-tree-keyboard.ts](tree/use-tree-keyboard.ts), [tree/use-tree-dnd.ts](tree/use-tree-dnd.ts), [tree/use-tree-file-drop.ts](tree/use-tree-file-drop.ts)
- **Tree patches, refresh by path, archive** — [tree-patch.ts](tree-patch.ts), `patchTree`/`refreshTreePaths` in [vault tree](vault/use-vault-tree.ts), [use-archive-tree-refresh.ts](use-archive-tree-refresh.ts) (`refreshTree` is the full reload)
- **Folder cards/counts/icons** — [folder-view.tsx](folder-view.tsx), [folder-view-utils.ts](folder-view-utils.ts), [icon-values.ts](icon-values.ts), [icon-value.tsx](icon-value.tsx), [lazy Lucide catalog](icons/lucide-catalog.ts)
- **Open/create/rename/move/delete** — [file-actions/](file-actions/), [workspace-mutations.ts](workspace-mutations.ts); [use-file-actions.ts](use-file-actions.ts) composes hooks; «Вернуть» of rename/move/merge: [undo-operation.ts](file-actions/undo-operation.ts)
- **Save/conflict/recovery lifecycle** — [autosave map](autosave/MAP.md)
- **Page header and floating bar** — [page-chrome](page-chrome/MAP.md): `page-header-bar.tsx` (back/forward, breadcrumb, focus, "⋯"), `page-floating-bar.tsx` (change, words, undo/redo, lock, settings), `page-menu.tsx`, `page-chrome-types.ts`
- **Notices of a note (strip and cards)** — [note-notices/](note-notices/MAP.md): `note-notices.tsx` (strip behind the bottom bar), `use-note-notices-store.ts`; worn by [document-editor.tsx](editor/document-editor.tsx); level look: [notices/](notices/notice-level.tsx)
- **Document editor and layers** — [editor map](editor/MAP.md), [use-layers.ts](use-layers.ts)
- **Canvas / Excalidraw** — [canvas map](canvas/MAP.md), Excalidraw editor: `MrDarkOm/AmbyNotes-Excalidraw` (external plugin repository), [orchestration/](orchestration/)
- **Databases** — [database map](database/MAP.md)
- **Creative workshop (amby.creative)** — `MrDarkOm/AmbyNotes-CreativeWorkshop` (external plugin repository) (loaded via [modules](../../lib/modules/MAP.md))
- **Search, tags, wiki navigation, graph** — [search](search-modal.tsx), [sidebar](sidebar-search.tsx), [quick](quick-open-modal.tsx), [scope](search-scope.ts), [anim](spotlight-motion.ts), [new](spotlight-create-actions.ts), [wiki](wiki-links.ts), [tags](tags/tag-focus-store.ts), [graph](graph-tab-view.tsx)
- **Settings UI** — [Settings map](settings/MAP.md)
- **Separate note windows** — [windows/use-note-windows.ts](windows/use-note-windows.ts) calls the [native window command](../../../src-tauri/src/commands/windows.rs), [windows/vault-window-lifecycle.ts](windows/vault-window-lifecycle.ts) owns the renderer session.
- **Sync settings and connect screen** — [sync map](sync/MAP.md)
- **Optional feature registration/profiles** — [module host map](../../lib/modules/MAP.md), [modules/](modules/), feature `*-module.tsx` files

## Folders

- [orchestration/](orchestration/) — What joins the surfaces: layouts, panes, splits, shortcuts, canvas and sketch buffers → [Orchestration](orchestration/MAP.md)
- [vault/](vault/), [windows/](windows/), [welcome/](welcome/) — Opening a vault, the watcher, the session, note windows, first start → [Vault session](vault/MAP.md)
- [tree/](tree/), [file-actions/](file-actions/) — File tree and what is done with files → [Tree and file actions](tree/MAP.md)
- [panels/](panels/) — Files, info, links, tags, favorites, history, archive → [Panels](panels/MAP.md)
- [ai/](ai/) — AI panel → [AI panel](ai/MAP.md)
- [tabs/](tabs/) — One tab, its icon, the pinned tabs and the scrolling strip of a pane, the tabs menu with its search
- [common/](common/) — Snapshot reader of the archive and the history, note picker, toolbar button, Markdown of a card
- [graph/](graph/) — Graph: module, settings, saved layout
- [history/](history/) — History: model, preview, module
- [outline/](outline/) — Headings of a note and the outline (a rail in the note; a list in the info sheet on a phone)
- [tags/](tags/), [links/](links/), [favorites/](favorites/), [modules/](modules/) — Modules of tags, links and favorites; choice of a starting set
- [note-modules/](note-modules/) — Templates and daily notes: dialogs, settings, store
- [plugins/](plugins/) — Workspace side of the plugin API and the built-in modules
- [icons/](icons/) — Names and data of the Lucide icons
- [backup/](backup/MAP.md), [notices/](notices/MAP.md), [mobile/](mobile/MAP.md), [whats-new/](whats-new/MAP.md) — Backups, notification centre, phone, "What's new"
- [web-tab/](web-tab/MAP.md) — Optional Browser module and native web page tabs

## Files of this folder by name

**Layout and panels**

- [use-resize-preview.ts](use-resize-preview.ts) — Pointer previews for splits, database columns, side peeks and images. Paint at most once per frame, restore on cancellation and commit on release. [split-style.ts](split-style.ts) shares pane and divider geometry with the split preview.

- [activity-bar.tsx](activity-bar.tsx), [activity-buttons.ts](activity-buttons.ts), [use-activity-dnd.ts](use-activity-dnd.ts), [dock-overflow.ts](dock-overflow.ts) — Rails with buttons, their order, and the sections kept under “More” in a low window
- [panel-definitions.tsx](panel-definitions.tsx), [panel-navigation.ts](panel-navigation.ts) — List of panels and actions, opening a panel from elsewhere
- [use-sidebar-layout.ts](use-sidebar-layout.ts), [resize-handle.tsx](resize-handle.tsx) — Sidebar widths. During a drag, only the matching `data-panel-resize` elements in the normal layout and header override the saved CSS width. Release commits it to the workspace.
- [use-overlays-store.ts](use-overlays-store.ts), [use-link-graph-store.ts](use-link-graph-store.ts) — Open dialogs, link graph

**Notes and saving**

- [external-note-reconciliation.ts](external-note-reconciliation.ts), [reload-open-notes.ts](reload-open-notes.ts) — Open notes after a change from outside
- [external-conflict-dialog.tsx](external-conflict-dialog.tsx), [held-drafts-store.ts](held-drafts-store.ts) — Question about a conflict, drafts that wait for an answer
- [markdown-recovery-load.ts](markdown-recovery-load.ts), [recovery-restore.ts](recovery-restore.ts) — Draft found when a note opens
- [pending-note-reads.ts](pending-note-reads.ts) — Notes read but not open yet: the watcher marks them so the load reads again
- [note-mutation-queue.ts](note-mutation-queue.ts) — One order for saving the text and the properties
- [layer-documents.ts](layer-documents.ts) — Which editor shows a file or a layer
- [source-editor.tsx](source-editor.tsx), [source-folding.ts](source-folding.ts), [source-insert-target.ts](source-insert-target.ts) — Source mode, its folding and insertion places
- [anchor-navigation.ts](anchor-navigation.ts), [after-open-note.ts](after-open-note.ts) — Going to a heading, waiting until a note has opened
- [use-session-document-loading.ts](use-session-document-loading.ts) — Notes of the last session

**Tree and vault**

- [tree-sort.ts](tree-sort.ts), [tree-type-filter.ts](tree-type-filter.ts), [sidebar-search-tree.ts](sidebar-search-tree.ts), [workspace-tree-utils.ts](workspace-tree-utils.ts) — Order, filter and helpers of the tree
- [watcher-tree-reconciliation.ts](watcher-tree-reconciliation.ts) — Watcher events while the app changes the tree itself
- [open-vault.ts](open-vault.ts), [vault-records.ts](vault-records.ts), [vault-preparing.tsx](vault-preparing.tsx) — Opening a vault, known vaults, the wait screen
- [show-in-file-manager.ts](show-in-file-manager.ts), [missing-tab-target.tsx](missing-tab-target.tsx) — "Show in", a tab whose folder is gone

**Dialogs and create menus**

- [new-item-modal.tsx](new-item-modal.tsx), [delete-confirmation-dialog.tsx](delete-confirmation-dialog.tsx), [hold-input-outside-dialog.ts](hold-input-outside-dialog.ts) — Create menu (and its dialog without a button), deletion, focus of a dialog that opens by itself
- [database-kinds.ts](database-kinds.ts), [database-kind-list.tsx](database-kind-list.tsx) — What a new database starts as
- [context-menu-guard.ts](context-menu-guard.ts), [manual-download-link.tsx](manual-download-link.tsx) — System context menu, manual download

**Presets, settings and theme**

- [presets.ts](presets.ts), [use-presets.ts](use-presets.ts), [starter-presets.ts](starter-presets.ts), [preset-migration.ts](preset-migration.ts), [preset-name-dialog.tsx](preset-name-dialog.tsx), [preset-reset-dialog.tsx](preset-reset-dialog.tsx) — Presets of the vault
- [modules.ts](modules.ts), [module-lifecycle.ts](module-lifecycle.ts), [supernotes-module.ts](supernotes-module.ts), [workspace-config-events.ts](workspace-config-events.ts) — Built-in modules, switching them, changes of the settings file
- [settings-dialog.tsx](settings-dialog.tsx), [settings-navigation.ts](settings-navigation.ts) — Settings window, opening a section
- [keyboard-shortcuts.ts](keyboard-shortcuts.ts), [theme-application.ts](theme-application.ts), [theme-library-migration.ts](theme-library-migration.ts) — Shortcuts, applying a theme

**Properties, tags and text**

- [property-options.ts](property-options.ts), [property-type-icons.ts](property-type-icons.ts) — Options and icons of property types
- [markdown-tags.ts](markdown-tags.ts), [sidebar-tags.tsx](sidebar-tags.tsx) — Tags in a text, the tag list
- [search-text.ts](search-text.ts), [text-style-palette.tsx](text-style-palette.tsx), [emoji-picker-warmup.tsx](emoji-picker-warmup.tsx) — Case-insensitive search, text colours, emoji preload
- [editor-warmup.tsx](editor-warmup.tsx) — Loads Canvas, Excalidraw and database code in pauses when the vault holds them, and the settings window

**Help, search and crash isolation**

- [help-modal.tsx](help-modal.tsx), [help-targets.ts](help-targets.ts), [use-help-targets.ts](use-help-targets.ts), [help-overlay-layout.ts](help-overlay-layout.ts), [help-shortcuts.tsx](help-shortcuts.tsx) — Interface help
- [quick-open-utils.ts](quick-open-utils.ts), [ranked-results.ts](ranked-results.ts) — Ranking of names
- [surface-error-boundary.tsx](surface-error-boundary.tsx) — Keeps a crash inside one area
- [use-icons-favorites.ts](use-icons-favorites.ts) — Reloads synced icons and favorites
