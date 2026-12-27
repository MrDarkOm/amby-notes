# Tiptap and Markdown map

Where things are. How they work, the rules and the traps: [details](details/MAP.md).

Owns rich editing and byte-preserving Markdown conversion.
Read [Markdown compatibility](../../../../docs/markdown-compatibility.md) and
[vault format](../../../../docs/vault-format.md) before serialization changes.

- **React/ProseMirror lifecycle** — [TiptapEditor.tsx](TiptapEditor.tsx), [editor-serialization-lifecycle.ts](editor-serialization-lifecycle.ts), [use-editor-serialization.ts](use-editor-serialization.ts) (the save gate, flushes, and text that cannot be written: [rules](../autosave/details/MAP.md))
- **Public conversion API and Live admission** — [markdown.ts](markdown.ts), [markdown-compatibility.ts](markdown-compatibility.ts), [markdown-meaning.ts](markdown-meaning.ts)
- **Source text kept per top-level block** — [markdown-block-source.ts](markdown-block-source.ts), [markdown-markup.ts](markdown-markup.ts)
- **Parse / serialize** — [markdown-parser.ts](markdown-parser.ts), [markdown-serializer.ts](markdown-serializer.ts), [markdown-unknown-content.ts](markdown-unknown-content.ts) (plugin nodes and marks become ordinary text)
- **Inline, block, table and raw markup handling** — [markdown-inline.ts](markdown-inline.ts), [markdown-block-plugins.ts](markdown-block-plugins.ts), [markdown-special-blocks.ts](markdown-special-blocks.ts), [markdown-table.ts](markdown-table.ts), [markdown-markup.ts](markdown-markup.ts)
- **Schema / extension registration** — [schema.ts](schema.ts) (preserves explicit link destinations on paste), [extensions.ts](extensions.ts), [plugin-extensions.ts](plugin-extensions.ts) (runtime plugin insertion preserving Tiptap priority order, schema rebuild detection), [marks/](marks/)
- **Unknown source preservation** — [opaque-markdown-node.ts](opaque-markdown-node.ts), [opaque-html-node.ts](opaque-html-node.ts)
- **Columns: structure, movement, width** — [columns-node.ts](columns-node.ts), [columns-transaction.ts](columns-transaction.ts), [column-resize.ts](column-resize.ts)
- **Block controls / conversions** — [BlockHandles.tsx](BlockHandles.tsx) (hooks `use-block-*.ts`, geometry `block-handles-geometry.ts`), [BlockActionsPanel.tsx](BlockActionsPanel.tsx), [BlockInsertPanel.tsx](BlockInsertPanel.tsx), [block-conversion.ts](block-conversion.ts), [menu-keyboard.ts](menu-keyboard.ts)
- **Typing and keyboard habits, Markdown paste** — [block-shortcuts.ts](block-shortcuts.ts) (`- [ ] `, `1) `, Backspace in a heading, Mod-D, Mod-Shift-arrows, Mod-K), [markdown-paste.ts](markdown-paste.ts), [indent-shortcut.ts](indent-shortcut.ts), [wrap-shortcuts.ts](wrap-shortcuts.ts)
- **Inline toolbar / slash menu** — [BubbleToolbar.tsx](BubbleToolbar.tsx), [slash-menu.ts](slash-menu.ts)
- **Suggestions while typing `[[` and `#`** — [inline-suggest.ts](inline-suggest.ts), [InlineSuggestPanel.tsx](InlineSuggestPanel.tsx), [link-suggestions.ts](link-suggestions.ts) (sources registered by [the workspace hook](../orchestration/use-link-suggestion-sources.ts))
- **Find in note (Live / Read)** — [find-in-note.ts](find-in-note.ts), [FindBar.tsx](FindBar.tsx); Source uses CodeMirror search in [source-editor.tsx](../source-editor.tsx)
- **Tables: rows, columns, alignment** — [table-commands.ts](table-commands.ts), [TableControls.tsx](TableControls.tsx), [markdown-table.ts](markdown-table.ts), [table-alignment.ts](table-alignment.ts)
- **Code block: colours, language, Copy** — [code-block.ts](code-block.ts)
- **Formulas and diagrams** — [markdown-math.ts](markdown-math.ts) (inline rules for parsing, serialization and rendering), [math-inline.ts](math-inline.ts), [rendered-source.ts](rendered-source.ts) (lazy KaTeX / Mermaid), display math in [opaque-markdown-node.ts](opaque-markdown-node.ts), diagrams in [code-block.ts](code-block.ts)
- **Footnotes** — [markdown-footnotes.ts](markdown-footnotes.ts) (reading), [footnote-nodes.ts](footnote-nodes.ts) (nodes, typing, insert), writing in [markdown-serializer.ts](markdown-serializer.ts)
- **Tags / wiki links / transclusions** — [tags-wikilinks.ts](tags-wikilinks.ts), [WikiLinkContextMenu.tsx](WikiLinkContextMenu.tsx), [transclusion-node.ts](transclusion-node.ts), [transclusion-view.tsx](transclusion-view.tsx)
- **Images / attachments / bookmarks / drops** — [amby-image.ts](amby-image.ts), [image-line.ts](image-line.ts) (picture-only line caret and typing), [media-drop.ts](media-drop.ts), [asset-resolver.ts](asset-resolver.ts), [attachment-kind.ts](attachment-kind.ts), [attachment-view.tsx](attachment-view.tsx), [bookmark-card.ts](bookmark-card.ts)
- **Amby blocks and callouts** — [amby-block-node.ts](amby-block-node.ts), [AmbyBlockView.tsx](AmbyBlockView.tsx), [callout-node.ts](callout-node.ts)
- **Source ↔ rich selection** — [markdown-selection.ts](markdown-selection.ts), pointer gaps: [use-gap-selection.ts](use-gap-selection.ts), [nearest-line.ts](nearest-line.ts)

## Other files

**Pictures**

- [ImageToolbar.tsx](ImageToolbar.tsx), [ImageLightbox.tsx](ImageLightbox.tsx), [ImageCropDialog.tsx](ImageCropDialog.tsx) — Toolbar, full-window viewer, crop dialog
- [amby-image-view.tsx](amby-image-view.tsx) — A picture, or a player or card for audio, video and PDF
- [image-commands.ts](image-commands.ts), [image-edit.ts](image-edit.ts), [image-actions.ts](image-actions.ts) — Commands of a picture, changes of its node, saving formats
- [image-crop.ts](image-crop.ts), [image-gallery.ts](image-gallery.ts), [image-save.ts](image-save.ts) — Crop geometry, pictures of the note, saving a file
- [image-failure.ts](image-failure.ts) — What is said when a picture or file fails
- [image-placement.ts](image-placement.ts), [image-drag-feedback.ts](image-drag-feedback.ts), [block-drop-geometry.ts](block-drop-geometry.ts) — Dragging a picture or a block
- [pasted-pictures.ts](pasted-pictures.ts), [word-paste.ts](word-paste.ts) — Pasted pictures; paste from Word

**Pages, sections and headings**

- [note-pages.ts](note-pages.ts), [note-page-controls.tsx](note-page-controls.tsx) — Pages of a note and their tabs
- [note-page-dialogs.tsx](note-page-dialogs.tsx), [note-page-template.ts](note-page-template.ts), [use-note-page-drag.ts](use-note-page-drag.ts) — Page dialogs, page from a template with a Markdown round-trip check, drag of the tabs
- [section-fold.ts](section-fold.ts), [section-range.ts](section-range.ts) — Folding of sections and `<details>`, what a fold hides
- [heading-hints.ts](heading-hints.ts), [missing-headings.ts](missing-headings.ts) — Hints after headings, adding missing headings

**Blocks and menus**

- [block-insert-items.ts](block-insert-items.ts), [block-menu-aliases.ts](block-menu-aliases.ts) — Items of the insert menu, words that find them
- [use-block-drag.ts](use-block-drag.ts), [use-block-handle-tracking.ts](use-block-handle-tracking.ts), [use-block-handle-visibility.ts](use-block-handle-visibility.ts) — Drag, position and visibility of the block handles
- [floating-menu-events.ts](floating-menu-events.ts), [use-smart-placement.ts](use-smart-placement.ts) — Closing the menus, placing them
- [math-block.ts](math-block.ts) — Making and changing a display formula
- [CalloutView.tsx](CalloutView.tsx), [EmojiPickerPanel.tsx](EmojiPickerPanel.tsx) — Look of a callout, emoji picker
- [block-anchors.ts](block-anchors.ts) — IDs of block links

**Typing and view**

- [editor-user-intent.ts](editor-user-intent.ts) — Whether a change was made by the person (the save gate)
- [insert-target.ts](insert-target.ts), [line-after-block.ts](line-after-block.ts), [empty-line-hint.ts](empty-line-hint.ts) — Where an insertion goes, the line after a block, the hint of an empty line
- [markdown-line-breaks.ts](markdown-line-breaks.ts), [markdown-readonly.ts](markdown-readonly.ts) — Line breaks in headings and cells, safe read-only HTML
- [link-open.ts](link-open.ts), [external-open.ts](external-open.ts) — Opening a link, a file or an address
- [selection-highlight.ts](selection-highlight.ts), [view-block.ts](view-block.ts) — Kept selection, the block a caret was in
- [use-touch-editing.ts](use-touch-editing.ts) — Touch gestures and the keyboard
- [transclusion-context.ts](transclusion-context.ts), [constants.ts](constants.ts) — Where embedded notes are read from, shared patterns

## Tests

[markdown.test.ts](markdown.test.ts), [markdown-block-source.test.ts](markdown-block-source.test.ts), [fixtures/](fixtures/),
the shared corpus [markdown-compatibility.json](../../../../tests/fixtures/markdown-compatibility.json).
