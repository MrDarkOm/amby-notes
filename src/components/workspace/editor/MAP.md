# Document editor map

Where things are. How they work, the rules and the traps: [details](details/MAP.md).

Owns the document surface, editing policy and controls. Public imports come through
[../document-editor.tsx](../document-editor.tsx) and [index.ts](index.ts).

- **Editor composition / mode admission** — [document-editor.tsx](document-editor.tsx), [note-editing-policy.ts](note-editing-policy.ts)
- **Body and active layer surface** — [document-body.tsx](document-body.tsx), [nested-notes-bar.tsx](nested-notes-bar.tsx) (buttons of the notes inside a note, drawn in parts), [word-count.ts](word-count.ts) (single-pass bottom-bar word count), [use-scrollbar-compensation.ts](use-scrollbar-compensation.ts), [module-required-fallback.tsx](module-required-fallback.tsx)
- **Mode preference** — [use-document-view-mode.ts](use-document-view-mode.ts), [picker list](use-file-picker-items.ts)
- **Title, header, breadcrumb, controls** — [document-title.tsx](document-title.tsx); the header and the bottom bar are adapters over the shared [page-chrome](../page-chrome/): [document-header.tsx](document-header.tsx) (layer switch, tabs), [document-menu.tsx](document-menu.tsx) (the "⋯" groups; a database's menu also has "Copy instructions for an agent", [copy-agent-guide.ts](../database/copy-agent-guide.ts)), [document-breadcrumbs.tsx](document-breadcrumbs.tsx) (folder crumbs; a module may replace them through the `NoteTrail` prop of the header, the workshop's path), [document-area-controls.tsx](document-area-controls.tsx)
- **Optional editor extensions & frames (`EditorFrame`, `NoteTrail`, `NoteProvider`, Tiptap/CodeMirror plugins)** — [document-body.tsx](document-body.tsx), [stable-editor-frame.tsx](stable-editor-frame.tsx), [host-surface-contexts.tsx](host-surface-contexts.tsx), [register-host-editor-contexts.ts](register-host-editor-contexts.ts), [editorExtension registry](../../../lib/modules/host/registries.ts) (external plugins include `MrDarkOm/AmbyNotes-CreativeWorkshop`)
- **Export** — [layer-export.ts](layer-export.ts) — CSV and SQL replay projected pages with all values and verify row IDs, revisions and projection before export. Cell text per property type: [database-export-values.ts](database-export-values.ts).
- **Rich Markdown internals** — [Tiptap map](../tiptap/MAP.md)
- **CodeMirror source surface** — [../source-editor.tsx](../source-editor.tsx)

- [document-layer-editor.tsx](document-layer-editor.tsx) — A layer drawn by a plugin's editor
- [document-actions.tsx](document-actions.tsx) — Layer buttons and their confirmation
- [document-breadcrumbs-utils.ts](document-breadcrumbs-utils.ts), [document-header-utils.ts](document-header-utils.ts) — Helpers of the breadcrumb and of dragging the header
- [empty-tab.tsx](empty-tab.tsx) — The screen with no vault open
- [heading-hints-context.ts](heading-hints-context.ts) — Placeholders after headings, given by the note's frame
- [note-pages-context.ts](note-pages-context.ts) — Whether a dossier is shown in pages
- [workspace-surface-context.ts](workspace-surface-context.ts) — The panel element that docked overlays attach to
- [editor-view-session.ts](editor-view-session.ts) — Caret, selection and history of a tab
- [view-position.ts](view-position.ts), [use-view-position.ts](use-view-position.ts) — Saved scroll and caret
- [editor-surface-profile.ts](editor-surface-profile.ts), [mobile-chrome-publisher.tsx](mobile-chrome-publisher.tsx) — Touch profile; the title and controls handed to the phone shell

## Before a change

Before changing which notes open in Live, read [Markdown compatibility](../../../../docs/markdown-compatibility.md)
and [vault format](../../../../docs/vault-format.md). Saves: [save lifecycle](../autosave/MAP.md).
Warnings of a note: [note notices](../note-notices/MAP.md).
