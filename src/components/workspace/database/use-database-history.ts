import type { DatabaseSummary } from "@/lib/storage"
import * as React from "react"
import { useTranslation } from "react-i18next"

import { useDocStore } from "../use-doc-store"
import { matchesShortcut } from "../keyboard-shortcuts"
import { useSettingsStore } from "../use-settings-store"
import { logger } from "@/lib/logger"
import { operationErrorText } from "@/lib/operation-errors"
import { undoDatabaseMutation, redoDatabaseMutation, getDatabaseHistoryStatus } from "@/lib/storage"

interface UseDatabaseHistoryParams {
  databaseId: string
  database: DatabaseSummary | undefined
  isDatabaseLocked: boolean
  retry: () => Promise<void>
  onCatalogChanged: (() => Promise<void>) | undefined
  /** Says something under the database (docs/notices.md, section 3: the response to an action). */
  onNotice?: (text: string | null) => void
}

/** The open pages with unsaved edits: undoing a row creation must not remove one of them. */
function unsavedPaths(): string[] {
  const { openDocs, unsavedFileIds, externalConflicts } = useDocStore.getState()
  return Object.values(openDocs)
    .filter((doc) => unsavedFileIds.has(doc.id) || Boolean(externalConflicts[doc.id]))
    .map((doc) => doc.path)
}

export function useDatabaseHistory({
  databaseId,
  database,
  isDatabaseLocked,
  retry,
  onCatalogChanged,
  onNotice,
}: UseDatabaseHistoryParams) {
  const { t } = useTranslation()
  const [historyStatus, setHistoryStatus] = React.useState<{ canUndo: boolean; canRedo: boolean }>({
    canUndo: false,
    canRedo: false,
  })

  const refreshHistoryStatus = React.useCallback(async () => {
    try {
      const status = await getDatabaseHistoryStatus(databaseId)
      setHistoryStatus({ canUndo: status.canUndo, canRedo: status.canRedo })
    } catch {
      // ignore
    }
  }, [databaseId])

  React.useEffect(() => {
    void refreshHistoryStatus()
  }, [refreshHistoryStatus, database])

  const handleUndo = React.useCallback(async () => {
    if (!historyStatus.canUndo || isDatabaseLocked) return
    try {
      onNotice?.(null)
      const result = await undoDatabaseMutation(
        databaseId,
        useSettingsStore.getState().prefs.files.deleteMode,
        unsavedPaths(),
      )
      setHistoryStatus({ canUndo: result.canUndo, canRedo: result.canRedo })
      if (result.refusal) onNotice?.(t(`databaseWorkspace.undoRefused.${result.refusal}`))
      await retry()
      if (onCatalogChanged) {
        await onCatalogChanged()
      }
    } catch (err) {
      logger.error("database.undo_failed", { databaseId, error: err })
      onNotice?.(operationErrorText(err))
    }
  }, [historyStatus.canUndo, isDatabaseLocked, databaseId, retry, onCatalogChanged, onNotice, t])

  const handleRedo = React.useCallback(async () => {
    if (!historyStatus.canRedo || isDatabaseLocked) return
    try {
      onNotice?.(null)
      const result = await redoDatabaseMutation(databaseId)
      setHistoryStatus({ canUndo: result.canUndo, canRedo: result.canRedo })
      if (result.refusal) onNotice?.(t(`databaseWorkspace.undoRefused.${result.refusal}`))
      await retry()
      if (onCatalogChanged) {
        await onCatalogChanged()
      }
    } catch (err) {
      logger.error("database.redo_failed", { databaseId, error: err })
      onNotice?.(operationErrorText(err))
    }
  }, [historyStatus.canRedo, isDatabaseLocked, databaseId, retry, onCatalogChanged, onNotice, t])

  React.useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      if (
        target &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)
      ) {
        return
      }

      if (e.defaultPrevented) return
      if (matchesShortcut(e, "Mod+Z")) {
        e.preventDefault()
        void handleUndo()
      } else if (
        matchesShortcut(e, "Mod+Shift+Z") ||
        (!/Mac/i.test(navigator.platform) && matchesShortcut(e, "Mod+Y"))
      ) {
        e.preventDefault()
        void handleRedo()
      }
    }

    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [handleUndo, handleRedo])

  return { historyStatus, refreshHistoryStatus, handleUndo, handleRedo }
}
