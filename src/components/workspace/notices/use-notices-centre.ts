import * as React from "react"

import { useNoteNoticesStore } from "../note-notices/use-note-notices-store"
import { useSyncNoticesStore } from "../sync/use-sync-notices-store"
import { useTabsStore } from "../use-tabs-store"
import { useDocStore } from "../use-doc-store"
import { useVaultStore } from "../use-vault-store"
import {
  deriveCentre,
  liveWarningIds,
  type Centre,
  type CentreDoc,
  type CentreInput,
} from "./centre-entries"
import { useAppNoticesStore } from "./use-app-notices-store"
import { useNoticesCentreStore } from "./use-notices-centre-store"

/**
 * What the notification centre says now, derived from the live causes in the stores (the status of the sync,
 * the open notes, the failed autosaves). The sections are not stored: they change with their causes.
 * Whoever reads it also lets a hidden record come back after its cause has gone.
 */
export function useNoticesCentre(): Centre {
  const vault = useVaultStore((state) => state.vault)
  const conflicts = useSyncNoticesStore((state) => state.conflicts)
  const stop = useSyncNoticesStore((state) => state.stop)
  const limits = useSyncNoticesStore((state) => state.limits)
  const itemErrors = useSyncNoticesStore((state) => state.itemErrors)
  const remoteDeleted = useSyncNoticesStore((state) => state.remoteDeleted)
  const restoreFailed = useSyncNoticesStore((state) => state.restoreFailed)
  // Only what the centre decides on, as one string: typing republishes `content` and `source` of the open
  // note, and that must not rebuild the centre.
  const openKey = useDocStore((state) =>
    JSON.stringify(
      Object.entries(state.openDocs).map(([key, doc]) => [
        key,
        doc.id,
        doc.path,
        doc.externallyDeleted === true,
        doc.externallyArchived === true,
      ]),
    ),
  )
  const tabs = useTabsStore((state) => state.tabs)
  const externalConflicts = useDocStore((state) => state.externalConflicts)
  const saveFailed = useNoteNoticesStore((state) => state.saveFailed)
  const layerConflicts = useNoteNoticesStore((state) => state.layerConflicts)
  const propertyFailed = useNoteNoticesStore((state) => state.propertyFailed)
  const draftOffers = useNoteNoticesStore((state) => state.draftOffers)
  const closedSaveFailures = useNoteNoticesStore((state) => state.closedSaveFailed)
  const appNotices = useAppNoticesStore((state) => state.notices)
  const hidden = useNoticesCentreStore((state) => state.hidden)
  const reconcile = useNoticesCentreStore((state) => state.reconcile)

  const openDocs = React.useMemo(() => {
    const docs: Record<string, CentreDoc> = {}
    for (const [key, id, path, deleted, archived] of JSON.parse(openKey) as [
      string,
      string,
      string,
      boolean,
      boolean,
    ][]) {
      docs[key] = {
        id,
        path,
        ...(deleted ? { externallyDeleted: true } : {}),
        ...(archived ? { externallyArchived: true } : {}),
      }
    }
    return docs
  }, [openKey])

  const tabbedKey = tabs
    .filter((tab) => tab.kind === "document")
    .map((tab) => tab.fileId)
    .join("\n")
  const tabbedDocIds = React.useMemo(
    () => (tabbedKey === "" ? [] : tabbedKey.split("\n")),
    [tabbedKey],
  )

  const input = React.useMemo<CentreInput>(
    () => ({
      vault,
      conflicts,
      stop,
      limits,
      itemErrors,
      openDocs,
      tabbedDocIds,
      externalConflicts,
      saveFailed,
      layerConflicts,
      propertyFailed,
      draftOffers,
      remoteDeleted,
      restoreFailed,
      closedSaveFailures,
      hidden,
      appNotices,
    }),
    [
      vault,
      conflicts,
      stop,
      limits,
      itemErrors,
      openDocs,
      tabbedDocIds,
      externalConflicts,
      saveFailed,
      layerConflicts,
      propertyFailed,
      draftOffers,
      remoteDeleted,
      restoreFailed,
      closedSaveFailures,
      hidden,
      appNotices,
    ],
  )
  const centre = React.useMemo(() => deriveCentre(input), [input])
  const liveWarnings = React.useMemo(() => liveWarningIds(input).join("\n"), [input])
  React.useEffect(() => {
    reconcile(liveWarnings === "" ? [] : liveWarnings.split("\n"))
  }, [liveWarnings, reconcile])
  return centre
}
