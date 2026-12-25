# Document editor: how it works

Where the files are: [the overview](../MAP.md).

Touch UI uses [the profile](../editor-surface-profile.ts), [gestures](../../tiptap/use-touch-editing.ts) and [the publisher](../mobile-chrome-publisher.tsx).

Before changing mode admission, read
[Markdown compatibility](../../../../../docs/markdown-compatibility.md) and
[vault format](../../../../../docs/vault-format.md). An existing mode preference
does not override the current document's Live admission (`roundTripCheck`: bytes kept without an edit, no block that would lose anything when rewritten). Admission is decided when the note is loaded (`document-editor.tsx` `admission`), never by typing; Live edits do not switch to Source, and only the user's own switch lifts a forced Source. Malformed YAML
and identity conflicts have separate policies; preserve their source bytes.

Every warning of a note (external change, deleted file, `amby-id`/YAML errors, Live refusal, an unsaved draft, a failed
save, sync: second version, deleted/returned on another computer) is a card of [NoteNotices](../../note-notices/MAP.md) above the
bottom bar; there are no strips above the note. The editor passes the warning key of `noteEditingPolicy`; the note is read only
(`effectiveLocked`) while an offer to restore a draft waits for an answer.

The full Markdown editor offers [note pages](../../tiptap/note-page-controls.tsx) from first-level
headings. The `editor.notePages` setting (off / every note / only notes with `amby-pages: true`)
and the note's flag decide it in `notePagesRule`; [DocumentBody](../document-body.tsx) passes both.
Workshop dossiers default to pages by their shallowest heading level through [NotePagesDossierContext](../note-pages-context.ts),
which the editor and note menu share. The note menu item "Pages in this note" writes the flag through
`usePropertyActions` → `setNotePagesFlag` (Rust `set_note_pages_flag`; `amby-` keys are app-owned, so
not through the property panel commands) for the active note. The "Whole note / Show pages" switch is rendered into the title row through `NotePagesSlotContext`
(a slot in [DocumentTitle](../document-title.tsx)). Switching to the whole note is remembered per vault and note.

Content changes flow into the [save lifecycle](../../autosave/MAP.md), not direct I/O.
The dossier frame can append missing headings through `EditorHandle.appendMissingHeadings`.
[Source](../../source-editor.tsx) holds the latest CodeMirror `Text` until publication or a
lifecycle flush. The dirty signal still reaches autosave immediately.

[Mounted document views](../../orchestration/document-editor-retention.ts) share a window-wide
cache of four hidden Markdown editors. The cache flushes an editor before evicting it and
keeps dirty, saving, conflicted and composing editors mounted. [Tab view snapshots](../editor-view-session.ts)
retain Source selection and history when the text still matches and the caret in Live Preview.
The tab's saved scroll offset is reapplied on remount. Tabs that have shown another layer
and Live Preview notes with legacy database blocks keep their existing view lifetime.

Phone: [view-position.ts](../view-position.ts) persists scroll and caret.

[Live](../../tiptap/note-pages.ts) and [Source](../../source-editor.tsx) check the current editor
buffer on click, then publish the edit through their usual undo and autosave paths.
Use the existing document buffer for views of the same note. See database
[editor-surface-lease.ts](../../database/peek/editor-surface-lease.ts) for peek ownership.

Tests: [note-editing-policy.test.ts](../note-editing-policy.test.ts),
[document-title.test.tsx](../document-title.test.tsx),
[module-required-fallback.test.tsx](../module-required-fallback.test.tsx),
[source-editor.test.tsx](../../source-editor.test.tsx), plus current colocated editor tests.

Archive and history share the isolated [snapshot reader](../../common/snapshot-preview.tsx),
[snapshot Read surface](../../common/snapshot-read-preview.tsx) and [extensions](../../common/snapshot-extensions.ts).
They reuse the Live schema/parser, reject document-changing transactions and never join autosave.
The [read-only image view](../../common/snapshot-image.tsx) uses [snapshot asset paths](../../common/snapshot-assets.ts) to resolve attachments from an explicit preview path (archived payload for Archive, original note for History); historical image bytes are not versioned. Live external blocks remain inert; Source mode keeps the full original text.

Database layers in open notes resolve their document identity and attached
manifest through [document-database-layer.ts](../../database/document-database-layer.ts).
The tree's manifest entry is available while the database catalog refreshes.
[layer-documents.ts](../../layer-documents.ts) resolves the visible editor from the physical file and active modules, including when a cached pane loses an attached layer.
