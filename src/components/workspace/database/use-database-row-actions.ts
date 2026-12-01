import type { DatabaseSummary } from "@/lib/storage"
import * as React from "react"

import { useTranslation } from "react-i18next"

import { logger } from "@/lib/logger"

import {
  applyDatabaseValueBatch,
  createDatabaseRow,
  type DatabaseFieldRef,
  type DatabaseRow,
  type DatabaseRowTemplate,
  type CreatedDatabaseRow,
} from "@/lib/storage"
import { useDatabaseStore } from "./database-store"

import { newRecordLane } from "./new-record-lane"

import { createRelationTargetRow } from "./use-property-mutation"
import { ShownError, operationErrorText, warningNotices } from "@/lib/operation-errors"

interface UseDatabaseRowActionsParams {
  databaseId: string
  vaultGeneration: number | null
  database: DatabaseSummary | undefined
  groupField: DatabaseFieldRef | null
  mutationBusy: boolean
  setMutationBusy: React.Dispatch<React.SetStateAction<boolean>>
  setMutationError: React.Dispatch<React.SetStateAction<string | null>>
  setSelectedRowId: React.Dispatch<React.SetStateAction<string | null>>
  onRowCreated: ((row: CreatedDatabaseRow) => Promise<void>) | undefined
  onCatalogChanged: (() => Promise<void>) | undefined
  retry: () => Promise<void>
  refreshHistoryStatus: () => Promise<void>
}

export function useDatabaseRowActions({
  databaseId,
  vaultGeneration,
  database,
  groupField,
  mutationBusy,
  setMutationBusy,
  setMutationError,
  setSelectedRowId,
  onRowCreated,
  onCatalogChanged,
  retry,
  refreshHistoryStatus,
}: UseDatabaseRowActionsParams) {
  const { t } = useTranslation()
  const [rowDialogOpen, setRowDialogOpen] = React.useState(false)
  const [rowTitle, setRowTitle] = React.useState("")
  const [rowTemplate, setRowTemplate] = React.useState<DatabaseRowTemplate>({ kind: "empty" })
  // Set when the page is added from a board lane: it is created in that lane.
  const [rowLaneKey, setRowLaneKey] = React.useState<string | null>(null)

  const openRowDialog = React.useCallback(
    (template: DatabaseRowTemplate) => {
      setRowTemplate(template)
      setRowLaneKey(null)
      setRowTitle("")
      setMutationError(null)
      setRowDialogOpen(true)
    },
    [setMutationError],
  )

  const openRowDialogInLane = React.useCallback(
    (laneKey: string) => {
      // The column's "+" starts from the database's default template like the toolbar's New;
      // the column's own value is written after it and wins over the template's.
      openRowDialog({ kind: "default" })
      setRowLaneKey(laneKey)
    },
    [openRowDialog],
  )

  const createRow = React.useCallback(async () => {
    if (vaultGeneration === null || !rowTitle.trim() || mutationBusy) return
    setMutationBusy(true)
    setMutationError(null)
    try {
      // A page added from a board lane belongs to that lane: the lane's value is written with
      // the note and wins over the template's, so Undo removes the page in one step.
      const groupProperty =
        rowLaneKey && groupField?.kind === "property"
          ? database?.properties.find((candidate) => candidate.propertyId === groupField.propertyId)
          : undefined
      const created = await createDatabaseRow({
        expectedGeneration: vaultGeneration,
        databaseId,
        title: rowTitle.trim(),
        template: rowTemplate,
        lane: newRecordLane(groupProperty, rowLaneKey),
      })
      logger.info("database.create_row", {
        databaseId,
        noteId: created.noteId,
        title: rowTitle.trim(),
        template: rowTemplate.kind,
      })
      void refreshHistoryStatus()
      setSelectedRowId(created.noteId)
      setRowTitle("")
      setRowDialogOpen(false)
      const refreshResults = await Promise.allSettled([onRowCreated?.(created), retry()])
      const refreshFailure = refreshResults.find(
        (result): result is PromiseRejectedResult => result.status === "rejected",
      )
      const notices = warningNotices(created.warnings)
      if (refreshFailure) {
        notices.push(operationErrorText(refreshFailure.reason))
      }
      setMutationError(notices.length ? notices.join("; ") : null)
    } catch (error) {
      logger.error("database.create_row_failed", { databaseId, title: rowTitle.trim(), error })
      setMutationError(operationErrorText(error))
    } finally {
      setMutationBusy(false)
    }
  }, [
    database?.properties,
    databaseId,
    groupField,
    mutationBusy,
    onRowCreated,
    refreshHistoryStatus,
    retry,
    rowLaneKey,
    rowTemplate,
    rowTitle,
    vaultGeneration,
    setMutationBusy,
    setMutationError,
    setSelectedRowId,
  ])

  const handleCreateRelationRow = React.useCallback(
    async (targetDatabaseId: string, rowTitleText: string): Promise<string | void> => {
      if (vaultGeneration === null || !rowTitleText.trim() || mutationBusy) return
      setMutationBusy(true)
      setMutationError(null)
      try {
        const createdNoteId = await createRelationTargetRow(
          vaultGeneration,
          targetDatabaseId,
          rowTitleText,
        )
        await Promise.allSettled([onCatalogChanged?.(), retry()])
        return createdNoteId
      } catch (error) {
        logger.error("database.create_relation_row_failed", {
          targetDatabaseId,
          title: rowTitleText.trim(),
          error,
        })
        setMutationError(operationErrorText(error))
      } finally {
        setMutationBusy(false)
      }
    },
    [mutationBusy, onCatalogChanged, retry, vaultGeneration, setMutationBusy, setMutationError],
  )

  const moveRowToGroup = React.useCallback(
    async (row: DatabaseRow, laneKey: string) => {
      if (!groupField || groupField.kind !== "property" || vaultGeneration === null) return
      const groupProperty = database?.properties.find(
        (candidate) => candidate.propertyId === groupField.propertyId,
      )
      if (
        !groupProperty ||
        (groupProperty.propertyType !== "select" && groupProperty.propertyType !== "status")
      ) {
        throw new ShownError(t("databaseBoard.unsupportedValue"))
      }
      // A card without a value (the "No value" lane) has no stored value to copy.
      const typed = { type: groupProperty.propertyType }
      await applyDatabaseValueBatch({
        expectedGeneration: vaultGeneration,
        databaseId,
        operationId: `board-${Date.now()}-${row.noteId}`,
        cells: [
          {
            noteId: row.noteId,
            propertyId: groupField.propertyId,
            valueJson:
              laneKey === "__empty__" ? undefined : JSON.stringify({ ...typed, optionId: laneKey }),
            expectedRevision: row.rowRevision,
          },
        ],
      })
      retry()
      // The other views (table, list, gallery) hold their own copy of the rows: they reload too.
      useDatabaseStore.getState().invalidateHosts()
      void refreshHistoryStatus()
    },
    [database?.properties, databaseId, groupField, refreshHistoryStatus, retry, t, vaultGeneration],
  )

  return {
    rowDialogOpen,
    setRowDialogOpen,
    rowTitle,
    setRowTitle,
    createRow,
    openRowDialog,
    openRowDialogInLane,
    handleCreateRelationRow,
    moveRowToGroup,
  }
}
