# Workspace orchestration map

Hooks and surfaces that [workspace-orchestration.tsx](../workspace-orchestration.tsx) joins. State belongs to the stores of [the workspace](../MAP.md).

**Layouts**

- [workspace-normal-layout.tsx](workspace-normal-layout.tsx), [workspace-focus-layout.tsx](workspace-focus-layout.tsx), [single-pane-content.tsx](single-pane-content.tsx) — Usual window, focus mode, one pane (focus and phone)
- [workspace-overlays.tsx](workspace-overlays.tsx), [workspace-settings-overlay.tsx](workspace-settings-overlay.tsx), [global-create-dialogs.tsx](global-create-dialogs.tsx) — Dialogs over the workspace
- [use-workspace-dock.tsx](use-workspace-dock.tsx), [use-preset-menu.ts](use-preset-menu.ts), [use-panel-presence.ts](use-panel-presence.ts), [use-panel-render-props.tsx](use-panel-render-props.tsx) — Dock, preset menu, panels
- [lazy-surfaces.tsx](lazy-surfaces.tsx), [module-flags.ts](module-flags.ts), [workspace-constants.ts](workspace-constants.ts) — Parts loaded on demand, switched-on modules, constants

**Panes, tabs and editors**

- [use-workspace-splits.ts](use-workspace-splits.ts), [use-pane-renderers.tsx](use-pane-renderers.tsx), [use-pane-editor-props.tsx](use-pane-editor-props.tsx) — Splits, what a pane shows
- [use-header-tabs.ts](use-header-tabs.ts), [connected-tab-bars.tsx](connected-tab-bars.tsx) — Tabs as the strips draw them
- [cached-document-editor.tsx](cached-document-editor.tsx), [document-editor-retention.ts](document-editor-retention.ts), [use-document-editor-retention.ts](use-document-editor-retention.ts) — Editors kept while hidden
- [use-active-document.ts](use-active-document.ts), [use-inspected-document.ts](use-inspected-document.ts), [fallback-document.ts](fallback-document.ts) — Active note, the note the panels show
- [use-view-lock.ts](use-view-lock.ts), [use-workspace-shortcuts.ts](use-workspace-shortcuts.ts) — View mode and lock, shortcuts

**Canvas, sketches and layers**

- [use-canvas-workspace.ts](use-canvas-workspace.ts), [use-sketch-workspace.ts](use-sketch-workspace.ts), [use-layer-workspace.ts](use-layer-workspace.ts) — Their buffers, recovery and saving
- [use-layer-load-effects.ts](use-layer-load-effects.ts), [layer-draft.ts](layer-draft.ts), [remap-external-layers.ts](remap-external-layers.ts), [canvas-load-dedup.ts](canvas-load-dedup.ts) — Loading, drafts, moved files, one load at a time

**Actions and results**

- [use-vault-actions.ts](use-vault-actions.ts), [use-property-actions.ts](use-property-actions.ts), [use-document-restore.ts](use-document-restore.ts) — Actions with vaults, properties and deleted notes
- [apply-mutation-result.ts](apply-mutation-result.ts), [reread-note-properties.ts](reread-note-properties.ts), [use-link-suggestion-sources.ts](use-link-suggestion-sources.ts) — Result of a change, reread properties, names for `[[`

## How it works

Link graph: [lazy store](../use-link-graph-store.ts).
Dialogs: [store](../use-overlays-store.ts), shown by [workspace-overlays.tsx](workspace-overlays.tsx). Tab strips read the unsaved mark themselves ([connected-tab-bars.tsx](connected-tab-bars.tsx)). The root takes the active document through [use-active-document.ts](use-active-document.ts) (identity, path, default layer; never the text), and the pane renderers read buffers from the doc store when they run, not from a prop.
