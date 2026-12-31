# Notices of a note: how it works

Where the files are: [the overview](../MAP.md).

The pill is there only while the note has a notice. Folded it is one button (`aria-expanded`, `data-testid="note-notices-strip"`) that fits its content up to
about 20rem: the icon of the most serious level, the title of its card cut to one line, "+N" for the other cards and a chevron. `NOTICE_TITLE_MS` after the last new notice it rests as a circle with the icon only (`data-resting`); the mouse, keyboard focus or a new notice brings the title back ([tests](../note-notices-rest.test.tsx)). Open, the same
button is the header row of a rounded panel (`note-notices-frame`, popover surface, border, soft shadow, about 24rem, never wider than
the note area: `data-note-area` in [document-body.tsx](../../editor/document-body.tsx) is measured with a `ResizeObserver`): the icon, "Note notices · N",
a chevron, and under it the cards (`note-notices-stack`) as tiles, most serious first (danger, decision, warning, information; the order inside a level is the order
they are collected in), with limited height and scrolling inside (animation by the motion tokens, instant for reduced motion). The level of a card (`danger`, `decision`, `warning`, `info`) says how it looks, how it is announced
and whether it opens the panel by itself: only `danger` and `decision` do, when a new one appears or when the note is opened
(`noticeIsUrgent` in [notice-look.ts](../../notices/notice-look.ts); `data-urgent` on a card is derived from its level). Today these are a
sync conflict, a note deleted on another computer, a deleted or externally changed file, a failed save of the text or of a property, a
draft to restore, a lost id (`workspace.identityReadOnly`), properties that are read only, and the choice after an edit made here and
in an old version. Warnings (a damaged or unterminated header, a file that is only source, a newer format, a bad line, differing
values after the migration) and information ("returned", "moved", "carried over", a rename hint, an old version) wait for a click on
the pill. The icon takes the colour of the most serious level among the cards (`data-level` on the strip; `mostSeriousNoticeLevel`). A card goes away when its source stops saying it. The
remote-deletion card steps in front of the general "file deleted" card until the way back from the archive fails. While a draft
offer waits, `document-editor.tsx` keeps the note read only so typing cannot overwrite the draft in the journal.

**A sync conflict of a note** is, in the card, in the notification centre ([sync-vault-parts.tsx](../../sync/sync-vault-parts.tsx)) and in the settings, a title
("“Name” was changed on two computers"), "Both versions are safe" and one button, "Compare": no paths, no legend; the choice is made in
[the comparison](../../sync/sync-compare-dialog.tsx) (docs/notices.md, section 10). Its sides are "Version in the note" and "Second version",
not "this" and "the other computer": by Р7 the path stays with whoever reached the server first, but the engine does not record whose
version the second one is. Two main buttons (`keepOriginal`, `keepCopy`); `keepBoth` is in the menu "…"; once a difference is chosen otherwise the main button becomes
"Put together from the chosen" (`resolveConflictWithText`, with "Reset the choice"; the whole-version buttons go away). After the port answers, [conflict-outcome.ts](../../sync/conflict-outcome.ts) records the result: a line in the journal of the [notification centre](../../notices/MAP.md) in every case, and, when the note is open, a `ConflictOutcome` in the sync store that is an `info` card here (it leaves with the note). `keepOriginal` sends the other version to the trash; `keepCopy` and the assembled text
leave a `sync-overwrite` snapshot in the history ("Open the history" is `requestOpenPanel` in [panel-navigation.ts](../../panel-navigation.ts)); `keepBoth` makes it a note.

**The merge of the edits of two computers** (`sync-merged`, docs/notices.md, section 12) is a quiet `info` card "The edits of two computers were merged — the earlier version is in the history" with "Open the history" for an open note (`merged` of `use-note-notices-store.ts`; it waits for a click on the strip and leaves with the note or when closed) and a line of the journal.

Tests: [note-notices.test.tsx](../note-notices.test.tsx), [document-editor-notices.test.tsx](../../editor/document-editor-notices.test.tsx),
[sync-notices.test.tsx](../../sync/sync-notices.test.tsx).
