import * as React from "react"
import { useTranslation } from "react-i18next"
import { syncErrorMessage } from "@/lib/sync/sync-errors"
import { type ConflictChoice, type NotePick, type SyncPort } from "@/lib/sync/sync-port"

export interface RowContext {
  leave: () => void
  openSync: () => void
  busy: boolean
  resolve: (id: string, choice: ConflictChoice) => void
  groups: {
    read: (id: string) => ReturnType<SyncPort["readGroupConflict"]>
    resolve: (id: string, picks: Record<string, NotePick>, stamp: string) => Promise<void>
    onError: (caught: unknown) => void
  }
}

/** What a card needs to act: where it leads and how a conflict is decided. */
export function useNoticeCardContext(
  port: SyncPort,
  onLeave: () => void,
  onOpenSync: () => void,
): { context: RowContext; error: string | null } {
  const { t } = useTranslation()
  const [resolving, setResolving] = React.useState<string | null>(null)
  const [error, setError] = React.useState<string | null>(null)
  const context: RowContext = {
    leave: onLeave,
    openSync: onOpenSync,
    busy: resolving !== null,
    resolve: (id, choice) => {
      if (resolving !== null) return
      setResolving(id)
      setError(null)
      port
        .resolveConflict(id, choice)
        .catch((caught) => setError(syncErrorMessage(caught, t)))
        .finally(() => setResolving(null))
    },
    // З69: a conflict of a group of note properties is chosen by notes here as in the settings.
    groups: {
      read: (id) => port.readGroupConflict(id),
      resolve: (id, picks, stamp) => {
        setError(null)
        return port.resolveGroupConflict(id, picks, stamp)
      },
      onError: (caught) => setError(syncErrorMessage(caught, t)),
    },
  }
  return { context, error }
}
