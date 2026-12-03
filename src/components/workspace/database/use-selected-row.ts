import type { ViewSettings } from "./view-config"
import * as React from "react"

import { type DatabaseRow } from "@/lib/storage"

interface UseSelectedRowParams {
  viewSettings: ViewSettings
  /** Opens a row in the current tab (`fullPage` open mode). */
  onOpenRowCurrentTab?: (row: DatabaseRow) => void
  /** Opens a row in a new tab (`newTab` open mode, and fallback for `fullPage`). */
  onOpenRowFullPage: ((row: DatabaseRow) => void) | undefined
  setSettingsOpen: React.Dispatch<React.SetStateAction<boolean>>
  displayRows: DatabaseRow[]
}

export function useSelectedRow({
  viewSettings,
  onOpenRowCurrentTab,
  onOpenRowFullPage,
  setSettingsOpen,
  displayRows,
}: UseSelectedRowParams) {
  const [selectedRowId, setSelectedRowId] = React.useState<string | null>(null)
  // A card opened from a board lane may not be in the loaded table page.
  const [selectedRowSnapshot, setSelectedRowSnapshot] = React.useState<DatabaseRow | null>(null)

  const openRow = React.useCallback(
    (row: DatabaseRow) => {
      if (viewSettings.openMode === "newTab" && onOpenRowFullPage) {
        onOpenRowFullPage(row)
        return
      }
      if (viewSettings.openMode === "fullPage") {
        if (onOpenRowCurrentTab) {
          onOpenRowCurrentTab(row)
          return
        }
        if (onOpenRowFullPage) {
          onOpenRowFullPage(row)
          return
        }
      }
      // Clicking the already-open row in peek toggles the panel closed.
      if (selectedRowId === row.noteId) {
        setSelectedRowId(null)
        return
      }
      // The record takes the room of the settings panel.
      setSettingsOpen(false)
      setSelectedRowSnapshot(row)
      setSelectedRowId(row.noteId)
    },
    [onOpenRowCurrentTab, onOpenRowFullPage, selectedRowId, viewSettings.openMode, setSettingsOpen],
  )

  const selectedRow =
    displayRows.find((row) => row.noteId === selectedRowId) ??
    (selectedRowSnapshot?.noteId === selectedRowId ? selectedRowSnapshot : null)
  const selectedRowIndex = selectedRow ? displayRows.indexOf(selectedRow) : -1
  const selectAdjacentRow = (offset: number) => {
    if (selectedRowIndex < 0) return
    const next = displayRows[selectedRowIndex + offset]
    if (next) setSelectedRowId(next.noteId)
  }

  return {
    setSelectedRowId,
    setSelectedRowSnapshot,
    openRow,
    selectedRow,
    selectedRowIndex,
    selectAdjacentRow,
  }
}
