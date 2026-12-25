# Notices of a note map

Where things are. How they work, the rules and the traps: [details](details/MAP.md).

The pill of the notices of a note and the panel of cards it opens (docs/sync-plan.md, stage Э4б К3; docs/notices.md, section 7). The
pill is its own small element at the right edge of the floating bottom bar of the note, a gap (`bottom-2`) above the bar; it is not as wide as the bar and does not go under it.
[document-editor.tsx](../editor/document-editor.tsx) hands `NoteNotices` to [document-body.tsx](../editor/document-body.tsx) as `notices`, which
passes it to [document-area-controls.tsx](../editor/document-area-controls.tsx) and the `above` slot of
[page-floating-bar.tsx](../page-chrome/page-floating-bar.tsx); there is nothing above the note and no bulb.

- **Strip, panel of cards, what opens the panel by itself** — [note-notices.tsx](note-notices.tsx)
- **Look of a card: its level gives the icon, role and colours (docs/notices.md, step 1)** — `Card` in [notice-card.tsx](notice-card.tsx) takes `level` and wears [notices/notice-level.tsx](../notices/notice-level.tsx); the colours are `--notice-*` tokens in `src/themes/tokens/color.css`
- **Warnings and questions about the properties of the note (new format, rename hint, old version, unreadable file)** — [property-notices.tsx](property-notices.tsx), card in [notice-card.tsx](notice-card.tsx)
- **Properties of the note that did not go over to the database after a move into it: a `warning` card «The properties were not moved to the database» with a button that asks again** — [note-notices.tsx](note-notices.tsx), read from [file-actions/property-move-retry-store.ts](../file-actions/property-move-retry-store.ts) (written by `offerPropertiesToDatabase` in [use-document-mutations.tsx](../file-actions/use-document-mutations.tsx)); gone once the question is answered
- **Events with no other home (save failed, draft offer, note returned, a property not saved: closable, the only place it is said)** — [use-note-notices-store.ts](use-note-notices-store.ts)
- **Cards of a sync conflict (title with the name of the note, "both versions are safe", "Compare") and of what a choice did (`info`, with "Open the history" or "Close")** — [note-notices.tsx](note-notices.tsx); the outcomes come from [conflict-outcome.ts](../sync/conflict-outcome.ts) through [use-sync-notices-store.ts](../sync/use-sync-notices-store.ts) and leave with the note they are about
- **Sources read by the cards** — external conflicts and deletion: [use-doc-store.ts](../use-doc-store.ts); sync conflicts, remote deletions: [use-sync-notices-store.ts](../sync/use-sync-notices-store.ts); warning key: [note-editing-policy.ts](../editor/note-editing-policy.ts)
- **Writers** — `saveFailed`: [use-markdown-autosave.ts](../file-actions/use-markdown-autosave.ts); `draftOffers`: [use-document-loading.ts](../file-actions/use-document-loading.ts); `restored`, `merged`: [sync-notices-host.tsx](../sync/sync-notices-host.tsx); `closedSaveFailed`: [use-markdown-autosave.ts](../file-actions/use-markdown-autosave.ts); `recoveryProblems`: the journal in [recovery-drafts.ts](../../../lib/recovery-drafts.ts) through `subscribeRecoveryProblems` (a `warning` card, gone with the cause)

- **Whether the vault was asked about the new format of the properties** — [use-property-migration-store.ts](use-property-migration-store.ts)
