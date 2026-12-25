# Notification centre: how it works

Where the files are: [the overview](../MAP.md).

How a notice gets into the centre, by who writes it:

- **Derived (not stored):** sync conflicts, a stop of the sync, the limits of the plan and the files that failed
  (`useSyncNoticesStore`, fed by `SyncNoticesHost` from the status of the sync); the copies of the cards of open notes
  (`save-failed`, `external-deleted`, `external-change`, `draft`, `property-failed`, `remote-deleted`, `archived-elsewhere`) with the id
  `noteNoticeId(document id, card)`, so a decision in the strip or in the centre removes both; a failed autosave of a note that
  is no longer open (`closedSaveFailed` of `useNoteNoticesStore`, written by
  [use-markdown-autosave.ts](../../file-actions/use-markdown-autosave.ts), cleared by the next successful save or when the note is
  opened again; the text is in the recovery draft until then).
- **Journal:** a note that came back, the result of a choice in a conflict ([conflict-outcome.ts](../../sync/conflict-outcome.ts)),
  the merge of the edits of two computers (`sync-merged`; an open note also gets a quiet card), the copy of the vault made before
  the first pass, a failed automatic update.
- **Toasts** (only these): a new conflict of a note that is not open, a new stop of the sync, a failed autosave of a note that is
  not open. What exists at the start or at a change of the vault is not announced.
- **Name refused (`RenameHint`):** besides the tree row and the row, menu and card titles, the line stands under the title of an
  open note ([document-title.tsx](../../editor/document-title.tsx)) and of a database ([database-title-header.tsx](../../database/database-title-header.tsx),
  [use-database-title.ts](../../database/use-database-title.ts)), and in the dialogs of a database (new view, page, field:
  [database-dialogs.tsx](../../database/database-dialogs.tsx)); there it is not repeated above the table.
- **Still loading:** [background-loads-notice.tsx](../background-loads-notice.tsx)
- **The place beside the bell** is lifted above the workspace switcher of the sidebar (`data-workspace-switcher` in
  [files-panel.tsx](../../panels/files-panel.tsx)), see [use-bell-anchor.ts](../use-bell-anchor.ts).

Tests sit beside the files: [centre-entries.test.ts](../centre-entries.test.ts), [notices-centre.test.tsx](../notices-centre.test.tsx),
[notice-toasts.test.tsx](../notice-toasts.test.tsx), [notices-sources.test.tsx](../notices-sources.test.tsx),
[notice-journal.test.ts](../../../../lib/notices/notice-journal.test.ts).

A refusal under a property editor or in a cell is a [NoticeLine](../notice-line.tsx) (`warning`; a cell's mark is `noticeTextClass` in [notice-look.ts](../notice-look.ts)). The line under the tree may carry one retry button (`action` of its store).

App notices support one async action.
