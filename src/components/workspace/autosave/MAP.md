# Save, recovery and conflict map

Where things are. How they work, the rules and the traps: [details](details/MAP.md).

Use this route for lost edits, stale dirty flags, vault switches and external edits.
Read [vault format](../../../../docs/vault-format.md) before changing persistence.

- **Editor callbacks, save scheduling** — [use-markdown-autosave.ts](../file-actions/use-markdown-autosave.ts)
- **Per-document save coordination** — [autosave-coordinator.ts](autosave-coordinator.ts)
- **Flush/cancel across lifecycle boundaries** — [autosave-lifecycle.ts](autosave-lifecycle.ts)
- **Shared document buffers / dirty versions** — [use-doc-store.ts](../use-doc-store.ts), [document-buffer-lifecycle.ts](../document-buffer-lifecycle.ts)
- **Initial/recovery loading** — [use-document-loading.ts](../file-actions/use-document-loading.ts), [markdown-recovery-load.ts](../markdown-recovery-load.ts), [recovery-restore.ts](../recovery-restore.ts)
- **Watcher reconciliation** — [external-note-reconciliation.ts](../external-note-reconciliation.ts), [watcher-tree-reconciliation.ts](../watcher-tree-reconciliation.ts)
- **Conflict signal and UI** — [conflict-events.ts](conflict-events.ts), [external-conflict-dialog.tsx](../external-conflict-dialog.tsx), [hold-input-outside-dialog.ts](../hold-input-outside-dialog.ts) (typing never reaches a dialog that opened by itself, or behind it)
- **Queue and durable draft bridge** — [note-mutation-queue.ts](../note-mutation-queue.ts), [recovery-drafts.ts](../../../lib/recovery-drafts.ts)
- **Filesystem save and recovery** — [storage map](../../../lib/storage/MAP.md), [Rust map](../../../../src-tauri/src/MAP.md)

- **"Changed elsewhere" for canvases and sketches** — [file-revision-tracker.ts](file-revision-tracker.ts), moved files: `remap-layer-autosave.ts`, deleted files: [deleted-paths.ts](deleted-paths.ts)
- **History version before the first rewrite of a block** — [source-rewrite.ts](source-rewrite.ts)
- **Draft during nonstop typing** — [burst-draft.ts](burst-draft.ts)
- **Tests of races** — [autosave-real-integration.test.tsx](../../../../tests/component/autosave-real-integration.test.tsx), [document-persistence-stress.test.tsx](../../../../tests/component/document-persistence-stress.test.tsx)
