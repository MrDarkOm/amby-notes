# File tree and file actions map

The tree and what is done with files from it. Data of the tree: [vault session](../vault/MAP.md); messages: [notification centre](../notices/MAP.md).

**Tree**

- [sidebar-tree.tsx](sidebar-tree.tsx), [tree-row.tsx](tree-row.tsx), [index.ts](index.ts) — Tree, a row, the entry point
- [use-tree-keyboard.ts](use-tree-keyboard.ts), [use-tree-dnd.ts](use-tree-dnd.ts), [use-tree-file-drop.ts](use-tree-file-drop.ts) — Keyboard, dragging, files dropped from outside
- [bundle-folders.ts](bundle-folders.ts) — Notes with layers shown as folders
- [tree-icons.tsx](tree-icons.tsx), [tree-metrics.ts](tree-metrics.ts), [tree-scrollbar.tsx](tree-scrollbar.tsx), [tree-types.ts](tree-types.ts) — Icons, sizes, scrollbar, types
- [use-scroll-margin.ts](use-scroll-margin.ts), [use-stable-callback.ts](use-stable-callback.ts) — Helpers of the drawing
- [tree-message.tsx](tree-message.tsx), [use-tree-message-store.ts](use-tree-message-store.ts) — The line under the tree

**File actions**

- [index.ts](../file-actions/index.ts) — Entry point
- [use-document-crud.ts](../file-actions/use-document-crud.ts), [use-document-mutations.tsx](../file-actions/use-document-mutations.tsx) — Create and delete; rename, move and merge
- [rename-outcome.ts](../file-actions/rename-outcome.ts), [action-failure.ts](../file-actions/action-failure.ts) — What is said when an action fails
- [undo-operation.ts](../file-actions/undo-operation.ts) — Undo of rename, move and merge
- [use-document-loading.ts](../file-actions/use-document-loading.ts), [found-draft.ts](../file-actions/found-draft.ts) — Loading a note, a found draft
- [use-markdown-autosave.ts](../file-actions/use-markdown-autosave.ts), [has-unsaved-text.ts](../file-actions/has-unsaved-text.ts) — Saving a note, unsaved text
- [property-migration.ts](../file-actions/property-migration.ts), [property-move-retry-store.ts](../file-actions/property-move-retry-store.ts) — Properties of a note moved into a database
- [use-wiki-navigation.ts](../file-actions/use-wiki-navigation.ts), [use-note-module-actions.ts](../file-actions/use-note-module-actions.ts) — Following a link, notes from templates
