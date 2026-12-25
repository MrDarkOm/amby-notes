# Tiptap and Markdown: how it works

Where the files are: [the overview](../MAP.md).

[Note pages](../note-pages.ts) decorate first-level heading ranges (dossiers: the top heading level)
without editing the document. The [tab controls](../note-page-controls.tsx) remember the selected tab per vault
and note. Explicit page edits use plugin metadata, including reorder and extraction, which move complete blocks.
[Pointer reorder](../use-note-page-drag.ts) previews changes in the tab row and compact list, then commits on drop.
Find searches the whole note and reveals the match's page. Heading links use [anchor navigation](../../anchor-navigation.ts).

Block-link IDs: [block-anchors.ts](../block-anchors.ts).

Drag: [placement](../image-placement.ts), [feedback](../image-drag-feedback.ts), [shared geometry](../block-drop-geometry.ts). Selection: [selection-highlight.ts](../selection-highlight.ts).

"Database view" opens the block picker. Insertion removes the slash text.
[AmbyBlockView](../AmbyBlockView.tsx) loads the embedded database view on render.
Date inserts the local ISO date. The [highlight mark](../marks/amby-highlight.ts) renders in Live Preview and Read.

Top-level blocks and list items retain their source while unchanged. `docToMarkdown` checks
the result before reusing kept bytes, including after movement. Live admission also checks
an independent Markdown reading (`markdown-meaning.ts`). Unsafe blocks keep their original
source (`isolateUnsafeBlocks`). Preserve column comments, order, widths and empty blocks.
[markdown.ts](../markdown.ts) caches one large admitted body by exact text and clones its JSON per editor.
New serializer rules require a lossless fixture and an unsupported-input case.

Markdown paste uses the note parser and creates new blocks without kept source,
rebuilt for the editor's schema. Behaviour that depends on
real typing, focus or the clipboard also has a case in
[the browser suite](../../../../../tests/e2e/).
Pasted pictures: [store](../pasted-pictures.ts). Word: [structure](../word-paste.ts).

Tag and wikilink decorations are kept between transactions: a cursor move reuses the
set, an edit maps it and looks again only at the text blocks it touched
(`changedTextRanges`). A decoration therefore outlives the position it was made at:
never write a position into its DOM or a closure, ask `inlineTokenRange` / `getPos`
when it is needed, and check the text before replacing it.

A GFM table has exactly one header row and keeps column alignment in its delimiter
row (`markdownSeparator`): change rows, columns and alignment through `table-commands.ts`,
which keeps both; cells are drawn aligned from that row only. Anything drawn inside a node view outside its content (the code block bar)
needs `ignoreMutation`, or a change to it makes the editor draw the node again.

A display formula is made and changed through [math-block.ts](../math-block.ts), which
refuses TeX that would not read back as the same block. The TeX being written is in the
node view's text area, not in the document, until it is applied.

Tests: [markdown.test.ts](../markdown.test.ts) and [fixtures/](../fixtures/).
The no-edit and edit invariants live in
[markdown-block-source.test.ts](../markdown-block-source.test.ts). Link titles ([markdown-link-title.test.ts](../markdown-link-title.test.ts)), ordered-list
numbers ([markdown-ordered-list.test.ts](../markdown-ordered-list.test.ts)), typed text,
columns and media have focused colocated tests. The shared indexing corpus is
[markdown-compatibility.json](../../../../../tests/fixtures/markdown-compatibility.json).
For mode policy follow [the editor map](../../editor/MAP.md); for saves follow
[the autosave map](../../autosave/MAP.md).
