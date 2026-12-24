# Save, recovery and conflict map

Use this route for lost edits, stale dirty flags, vault switches and external edits.
Read [vault format](../../../../docs/vault-format.md) before changing persistence.

| Stage                                    | Owner                                                                                                                                                                                                                                          |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Editor callbacks, save scheduling        | [use-markdown-autosave.ts](../file-actions/use-markdown-autosave.ts)                                                                                                                                                                           |
| Per-document save coordination           | [autosave-coordinator.ts](autosave-coordinator.ts)                                                                                                                                                                                             |
| Flush/cancel across lifecycle boundaries | [autosave-lifecycle.ts](autosave-lifecycle.ts)                                                                                                                                                                                                 |
| Shared document buffers / dirty versions | [use-doc-store.ts](../use-doc-store.ts), [document-buffer-lifecycle.ts](../document-buffer-lifecycle.ts)                                                                                                                                       |
| Initial/recovery loading                 | [use-document-loading.ts](../file-actions/use-document-loading.ts), [markdown-recovery-load.ts](../markdown-recovery-load.ts), [recovery-restore.ts](../recovery-restore.ts)                                                                   |
| Watcher reconciliation                   | [external-note-reconciliation.ts](../external-note-reconciliation.ts), [watcher-tree-reconciliation.ts](../watcher-tree-reconciliation.ts)                                                                                                     |
| Conflict signal and UI                   | [conflict-events.ts](conflict-events.ts), [external-conflict-dialog.tsx](../external-conflict-dialog.tsx), [hold-input-outside-dialog.ts](../hold-input-outside-dialog.ts) (typing never reaches a dialog that opened by itself, or behind it) |
| Queue and durable draft bridge           | [note-mutation-queue.ts](../note-mutation-queue.ts), [recovery-drafts.ts](../../../lib/recovery-drafts.ts)                                                                                                                                     |
| Filesystem save and recovery             | [storage map](../../../lib/storage/MAP.md), [Rust map](../../../../src-tauri/src/MAP.md)                                                                                                                                                       |

Body saves and standalone property writes share [note-mutation-queue.ts](../note-mutation-queue.ts).
Property edits increment a per-note revision before their optimistic update; older reads must
not replace that state. Publishing metadata never replaces dirty body text or its external-edit revision.
Pending property writes participate in the close/switch save barrier; new property
intents are blocked while `useVaultStore.switching` changes the backend context.
After a body save, the revision is published immediately and the affected note's property
refresh can complete independently of the save queue and recovery cleanup.

[load-vault.ts](../vault/load-vault.ts) closes the active workspace with `loadVault(null)`:
flush autosaves and persist its session before clearing buffers and returning to the start screen.
Canceling a failed-save confirmation leaves the vault attached. Window close and vault switch go through
`flushBeforeLeaving` / `mayLeaveAfterFlush` in [autosave-lifecycle.ts](autosave-lifecycle.ts): leaving is safe when every
edit is in its file or in a written recovery draft. When a save and its draft both failed (a full disk), the window stays
open and the switch stays put unless the person answers `closeWithUnsavedText` / `switchWithUnsavedText`. Detached records stay in
recent history (`VaultRecord.detached`); successful activation reconnects them.

A failed save of an open note sets `saveFailed` in [note-notices](../note-notices/MAP.md) (cleared by the next successful save or a
new load); a note that is no longer open gets a record of danger and a toast (`closedSaveFailed`), never a window of the system. A recovery draft that differs from the disk is
not asked about in a dialog: `resolveMarkdownRecoveryLoad` returns it as an `offer`, `use-document-loading.ts` registers it as a
draft offer (accept: draft into the buffer, history snapshot, queued save; reject: drop it from the journal) and the note stays read
only until the answer. The journal keeps the draft meanwhile. A closing window names the notes whose draft it leaves (`amby:recovery-draft-left`); [found-draft.ts](../file-actions/found-draft.ts) registers the offers and shows such a draft in a note that is already open. A window drops only its own draft (`discardRecoveryDraft`), or a found one the person decided about. Canvas and sketch ask in the window of the application (`confirmations.restoreDraft`, [layer-draft.ts](../orchestration/layer-draft.ts)): only the button "Do not restore" drops the draft; Escape or a click away keeps it and holds the layer ([held-drafts-store.ts](../held-drafts-store.ts)): the disk is shown read only and the question comes again when the layer is shown. A sketch or canvas that Amby itself deleted (to the trash) drops every later save of its closing editor: [deleted-paths.ts](deleted-paths.ts), used by `discardDeleted` of [use-layer-workspace.ts](../orchestration/use-layer-workspace.ts) (shared by [use-sketch-workspace.ts](../orchestration/use-sketch-workspace.ts) and [use-canvas-workspace.ts](../orchestration/use-canvas-workspace.ts)); the compare-and-swap write on the missing file would otherwise ask the question below, and "Overwrite" would bring the deleted file back (opening the path again lifts the guard). The question about overwriting a file changed elsewhere ([file-revision-tracker.ts](file-revision-tracker.ts)) and the questions of the vault switch and of the migration of ids ([load-vault.ts](../vault/load-vault.ts)) are asked the same way.

The save that may first rewrite a block's source asks for a history snapshot through
[source-rewrite.ts](source-rewrite.ts) (`rewritesSource` on the write).

Live Preview publishes its text 200 ms after the last key. During nonstop typing it hands the text to the
recovery draft alone about once a second through [burst-draft.ts](burst-draft.ts): a publication re-renders the note and stalls
typing in a large one. `null` withdraws that draft when the text is taken back or replaced. Phones publish instead.

Saves are serialized per file. A stale completion must not clear a newer edit;
recovery is retained until filesystem publication succeeds. Local unsaved changes
turn external changes/deletion into conflicts. Never silently close or overwrite
the dirty buffer. Follow the existing revision/generation checks across vault and
window lifecycle transitions; do not create a second autosave queue in a component.

Verification: colocated coordinator/lifecycle/integration tests,
[use-markdown-autosave.test.ts](../file-actions/use-markdown-autosave.test.ts),
[document-persistence-stress.test.tsx](../../../../tests/component/document-persistence-stress.test.tsx),
[autosave-real-integration.test.tsx](../../../../tests/component/autosave-real-integration.test.tsx)
(the real autosave, vault-data watcher/close paths and `reloadOpenNotes` over a fake storage port: the suite
to extend for races between typing, external changes, reloads and closing; `autosave-integration-harness.test.ts`
and the stress test use a fake renderer with its own dirty flag and cannot catch those),
then targeted browser/native scenarios. Include a failed save, a newer edit during
an in-flight save, external mutation and a vault/tab transition for relevant changes.

A rename or move can rewrite inbound links in other files. Rust sends `amby:files-changed` with the vault generation and actual rewritten paths; [use-vault-watcher.ts](../vault/use-vault-watcher.ts) queues it through the same clean-buffer reload / dirty-buffer conflict path as external changes, including in the originating window.

`amby:files-changed` also reports structural file actions, file saves in other windows, and snapshot/archive restores. Events carry the vault generation, and file saves identify the originating window. Database writes emit `amby:database-written` with affected note IDs and created paths; these enter the same reconciliation path. `amby:properties-written` rereads open properties with the property-version guard.
[Property rereads](../orchestration/reread-note-properties.ts) deduplicate each note ID in a watcher
batch. Sync notifications target the changed BLAKE3 property groups and use a vault-wide reread
when the shared layout or a legacy properties file changes.

Confirmed sync deletions (`sync-remote-deleted`, scoped by vault) also enter this queue: an OS
watcher event is not required to retain the open text, pause saving and show its deletion card.

When an external tree refresh no longer contains an open canvas or sketch, the tab and buffer remain available: the file revision check on the next save handles the missing or changed path. A tree refresh must not discard a potentially dirty layer.

`remap-layer-autosave.ts` moves a canvas or sketch revision baseline before remapping its queued save and changes the queued payload to the new path.

Recovery remapping checks the local queue for edits that arrive during the move. A draft already present at the destination is left intact along with the source; drafts other windows left move as they are and stay theirs.

A rename or move of a canvas, a sketch or their folder first holds their queued saves and waits for the running write (`holdLayerAutosavesInside` in [autosave-lifecycle.ts](autosave-lifecycle.ts), called by `handleRenameFile`), then resumes the queue under its new path: a write to the old path would ask the "changed elsewhere" question and "Overwrite" would bring the old file back.
