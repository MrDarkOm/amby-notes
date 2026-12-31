# Workspace: how it works

Where the files are: [the overview](../MAP.md).

Split modules: one tab, the strip and the tabs menu of `header-tabs.tsx` are in [tabs/](../tabs/). `use-vault-data.ts` is a facade over [vault/](../vault/): one hook per concern.

Tree drops use `src-tauri/src/commands/import_files.rs`. The [editor](../editor/MAP.md) and graph
use the page header and floating bar. Plugins access them through the [plugin API](../../../../packages/plugin-api/).
Graph preferences live in [graph settings](../graph/graph-settings.ts).

Synced icons and [favorites](../favorites/favorites-module.tsx) reload through [use-icons-favorites.ts](../use-icons-favorites.ts). Templates (for notes and [note pages](../tiptap/note-page-template.ts)) and daily notes: [note-modules/](../note-modules/), [use-note-module-actions.ts](../file-actions/use-note-module-actions.ts).

Crash isolation: [surface-error-boundary.tsx](../surface-error-boundary.tsx) (in `panel-host.tsx`, `SurfaceSuspense`).

"What's new" page after an update: [map](../whats-new/MAP.md).

Interface help: [help-modal.tsx](../help-modal.tsx) composes the modal map;
[help-targets.ts](../help-targets.ts) registers action anchors,
[use-help-targets.ts](../use-help-targets.ts) measures visible controls of the active pane,
[help-overlay-layout.ts](../help-overlay-layout.ts) owns clipping and leaders, and
[help-shortcuts.tsx](../help-shortcuts.tsx) reads configured bindings. Anchors are `data-help-target`;
visuals live in [help.css](../../../themes/areas/help.css).

Tab history holds file IDs, `__graph__`, and virtual IDs resolved by `tabKinds` (e.g. `creative:<projectId>#<sectionId>`).
Use `openItem(target, false, { inPlace: true })` for steps within a tab. The tabs store keeps 20 user-closed tabs
per window until the vault changes. Tab actions share the [session restore file check](../workspace-mutations.ts).
[Quick Open](../quick-open-utils.ts) and wiki suggestions cache keys by immutable list.
[Ranking](../ranked-results.ts) preserves ties. [Tree rows](../tree/tree-row.tsx) measure overflow on hover.

`prefs.files.folderClickToggles` makes folder activation expand only.
Folder selection opens a `folder` tab; derive content from the `TreeItem` tree. Icons share `EmojiPickerPanel`, `IconValue` and view-state overrides.
The root `sidebar-tree.tsx` and `document-editor.tsx` are compatibility entry points; follow their re-exports.

[Vault settings](../app-config.ts) seed new vaults from the welcome preference.
See [storage](../../../lib/storage/MAP.md) and [tests](../../../../tests/MAP.md).

Backup recovery: [map](../backup/MAP.md). Notification centre: [map](../notices/MAP.md). Mobile shell: [map](../mobile/MAP.md).
