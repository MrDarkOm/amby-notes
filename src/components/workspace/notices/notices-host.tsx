import * as React from "react"
import { useDatabaseLayoutUpgrade } from "../database/use-database-layout-upgrade"

import { useNoticeJournalStore } from "@/lib/notices/use-notice-journal-store"
import { useNoteNoticesStore } from "../note-notices/use-note-notices-store"
import { useDocStore } from "../use-doc-store"
import { useVaultStore } from "../use-vault-store"
import { BackgroundLoadsNotice } from "./background-loads-notice"
import { NoticeToastHost } from "./notice-toasts-host"
import { NoticesStack } from "./notices-stack"
import { useNoticeToastStore } from "./use-notice-toasts-store"

/**
 * What the notification centre needs running beside the workspace (docs/notices.md, section 5): the journal of
 * the vault that is open, the cleaning of the records of failed autosaves, the stack of cards beside the bell and the toasts. The sync side
 * (the status, the events) is [`SyncNoticesHost`](../sync/sync-notices-host.tsx).
 */
export function NoticesHost() {
  useDatabaseLayoutUpgrade()
  const vault = useVaultStore((state) => state.vault)

  // The journal belongs to the vault that is open. Records of a failed autosave or property belong to its session.
  React.useEffect(() => {
    useNoteNoticesStore.setState({ closedSaveFailed: {}, propertyFailed: {} })
    if (vault) void useNoticeJournalStore.getState().open(vault)
  }, [vault])

  // A note that was closed with a failed autosave is open again: its own strip and, for the draft, its offer
  // say it from now on, so the record of the closed note goes.
  React.useEffect(
    () =>
      useDocStore.subscribe((state) => {
        const failures = useNoteNoticesStore.getState().closedSaveFailed
        for (const fileId of Object.keys(failures)) {
          if (!state.openDocs[fileId]) continue
          useNoteNoticesStore.getState().setClosedSaveFailed(fileId, null)
          useNoticeToastStore.getState().dismiss(`closed-save-failed:${fileId}`)
        }
      }),
    [],
  )

  // The file of a note was deleted outside Amby. A save that failed around that moment failed for that
  // reason, and the card of the deletion says it: the text stays open with autosave held until the person
  // decides. So "could not be saved" is not said beside it (docs/notices.md, section 4). The write can fail
  // before or after the deletion is noticed, so both stores are watched.
  React.useEffect(() => {
    const settle = () => {
      const { openDocs } = useDocStore.getState()
      const { saveFailed, setSaveFailed } = useNoteNoticesStore.getState()
      for (const fileId of Object.keys(saveFailed))
        if (openDocs[fileId]?.externallyDeleted) setSaveFailed(fileId, false)
    }
    settle()
    const stopDocs = useDocStore.subscribe(settle)
    const stopNotices = useNoteNoticesStore.subscribe(settle)
    return () => {
      stopDocs()
      stopNotices()
    }
  }, [])

  return (
    <>
      <NoticesStack />
      <NoticeToastHost />
      <BackgroundLoadsNotice />
    </>
  )
}
