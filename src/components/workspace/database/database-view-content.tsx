import type { RenameOutcome } from "../file-actions/rename-outcome"
import type { ViewSettings } from "./view-config"
import type { SettingsPatch } from "./view-config"
import type { GroupSort } from "./view-config"
import type { DatabaseHostSession } from "./database-store"
import type { RowMenuModel } from "./row-menu"
import type { RowReorderConfig } from "./table-view"
import type { PropertyMutationRow } from "./use-property-mutation"
import type { DatabaseRowTemplate } from "@/lib/storage"
import type { DatabaseFilterNode } from "@/lib/storage"
import type { DatabaseSortSpec } from "@/lib/storage"
import { EMPTY_PROPERTIES } from "./empty-collections"
import type { DatabaseSummary, DatabaseViewSummary } from "@/lib/storage"
import * as React from "react"

import { useTranslation } from "react-i18next"
import { motion } from "motion/react"

import { motionTransition, motionTransitions } from "@/lib/motion-config"

import { cn } from "@/lib/utils"
import {
  type DatabaseFieldRef,
  type DatabaseRow,
  type DatabasePropertySummary,
} from "@/lib/storage"

import { TableView } from "./table-view"
import { BoardView, GalleryView, ListView } from "./layouts"

import { BoardLanesView } from "./board-lanes-view"
import { GalleryLanesView } from "./gallery-lanes-view"

import type { CardCellEdit } from "./database-value-cell"

import { BoardGroupPrompt } from "./board-group-prompt"

import { isOptionProperty } from "./option-model"

import { ChartView } from "./chart-view"

interface DatabaseViewContentProps {
  contentAreaRef: React.RefObject<HTMLDivElement | null>
  viewId: string | null
  selectedView: DatabaseViewSummary | undefined
  databaseId: string
  vaultGeneration: number | null
  queriesEnabled: boolean
  chartCategory: { kind: "property"; propertyId: string } | undefined
  queryFilter: DatabaseFilterNode | undefined
  searchQuery: string
  displayRows: DatabaseRow[]
  cardFieldIds: string[] | null
  cardEdit: CardCellEdit | undefined
  database: DatabaseSummary | undefined
  relationTitles: Record<string, string>
  activeHost: DatabaseHostSession
  loadNextPage: () => Promise<void>
  retry: () => Promise<void>
  openRow: (row: DatabaseRow) => void
  rowMenu: (row: DatabaseRow) => RowMenuModel
  rowReorder: RowReorderConfig
  isDatabaseLocked: boolean
  openRowDialog: (template: DatabaseRowTemplate) => void
  boardGroupProperty: DatabasePropertySummary | null
  viewSettings: ViewSettings
  querySorts: DatabaseSortSpec[]
  boardEnabled: boolean
  groupDisplay: { sort: GroupSort; order: string[]; hidden: string[]; hideEmpty: boolean }
  openRowDialogInLane: (laneKey: string) => void
  moveRowToGroup?: (row: DatabaseRow, laneKey: string) => Promise<void>
  /** Phone: the table shows values; it neither edits, renames nor deletes them. */
  readOnly?: boolean
  groupField: DatabaseFieldRef | null
  updateViewSettings: (patch: SettingsPatch) => void
  databases: DatabaseSummary[]
  handleOpenNote: (noteId: string) => void
  handleCreateRelationRow: (
    targetDatabaseId: string,
    rowTitleText: string,
  ) => Promise<string | void>
  titleColumnName: string | undefined
  onTitleColumnNameChange: ((name: string) => void) | undefined
  onRenameProperty: ((propertyId: string, name: string) => Promise<void> | void) | undefined
  persistPropertyName: (propertyId: string, nextName: string) => Promise<void>
  persistPropertyType: (
    propertyId: string,
    nextPropertyType: string,
    nextRelationTargetDatabaseId?: string,
  ) => Promise<void>
  computedErrors: { formula?: string; rollup?: string }
  renderPropertySettings: (property: DatabasePropertySummary) => React.JSX.Element | null
  onRenameRow: ((rowId: string, name: string) => Promise<RenameOutcome | void> | void) | undefined
  filteredFieldKeys: Set<string>
  setRequestedFilterField: React.Dispatch<React.SetStateAction<string | null>>
  setQueryPanel: React.Dispatch<React.SetStateAction<"sort" | "filter" | null>>
  sortValue: { key: string; direction: "asc" | "desc" } | null
  setSortValue: React.Dispatch<
    React.SetStateAction<{ key: string; direction: "asc" | "desc" } | null>
  >
  pendingCells: Set<string>
  cellErrors: Record<string, string>
  commitCell: (
    row: PropertyMutationRow,
    property: DatabasePropertySummary,
    valueJson?: string,
  ) => Promise<void>
  deleteProperty: (propertyId: string) => Promise<void>
  deleteRows: ((noteIds: string[]) => Promise<void>) | undefined
  setMutationError: React.Dispatch<React.SetStateAction<string | null>>
  setPropertyInsertBeforeId: React.Dispatch<React.SetStateAction<string | undefined>>
  setRelationTargetDatabaseId: React.Dispatch<React.SetStateAction<string>>
  setPropertyDialogOpen: React.Dispatch<React.SetStateAction<boolean>>
  tableSavedSettings: {
    widths: Record<string, number>
    wrapped: string[]
    frozenKey: string | null
  }
  activeHiddenPropertyIds: Set<string>
  activeView: DatabaseViewSummary | undefined
  setViewHiddenPropertyIds: (
    targetViewId: string,
    ids: Set<string> | string[] | ((current: Set<string>) => Set<string>),
  ) => void
  /** Currently open row ID in side/center peek, if any. */
  openRowId?: string | null
}

export function DatabaseViewContent({
  contentAreaRef,
  viewId,
  selectedView,
  databaseId,
  vaultGeneration,
  queriesEnabled,
  chartCategory,
  queryFilter,
  searchQuery,
  displayRows,
  cardFieldIds,
  cardEdit,
  database,
  relationTitles,
  activeHost,
  loadNextPage,
  retry,
  openRow,
  rowMenu,
  rowReorder,
  isDatabaseLocked,
  openRowDialog,
  boardGroupProperty,
  viewSettings,
  querySorts,
  boardEnabled,
  groupDisplay,
  openRowDialogInLane,
  moveRowToGroup,
  readOnly = false,
  groupField,
  updateViewSettings,
  databases,
  handleOpenNote,
  handleCreateRelationRow,
  titleColumnName,
  onTitleColumnNameChange,
  onRenameProperty,
  persistPropertyName,
  persistPropertyType,
  computedErrors,
  renderPropertySettings,
  onRenameRow,
  filteredFieldKeys,
  setRequestedFilterField,
  setQueryPanel,
  sortValue,
  setSortValue,
  pendingCells,
  cellErrors,
  commitCell,
  deleteProperty,
  deleteRows,
  setMutationError,
  setPropertyInsertBeforeId,
  setRelationTargetDatabaseId,
  setPropertyDialogOpen,
  tableSavedSettings,
  activeHiddenPropertyIds,
  activeView,
  setViewHiddenPropertyIds,
  openRowId = null,
}: DatabaseViewContentProps) {
  const { t } = useTranslation()
  return (
    <div ref={contentAreaRef} className="flex min-h-0 min-w-0 flex-1">
      {/* No bottom padding: the view reaches the bottom of the panel, and its sideways scrollbar
          keeps a small gap of its own (database.css). */}
      <div className="flex min-h-0 min-w-0 flex-1 gap-4 px-0 pt-2">
        <motion.div
          // A new view (or layout) fades and rises in instead of snapping.
          key={`${viewId ?? "none"}:${selectedView?.layout ?? "table"}`}
          className={cn(
            // No fill of its own: the page already paints it, and a second coat shows as a
            // darker panel under glass.
            // No rounding either: it would clip the scrollbars at the corners.
            "flex min-w-0 flex-1",
            // The grips of a table or list hang outside this surface.
            selectedView &&
              selectedView.layout !== "list" &&
              selectedView.layout !== "table" &&
              "overflow-hidden",
          )}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={motionTransition(motionTransitions.enter)}
        >
          {selectedView?.layout === "chart" && viewId ? (
            <ChartView
              databaseId={databaseId}
              expectedGeneration={vaultGeneration}
              enabled={queriesEnabled}
              category={chartCategory}
              filter={queryFilter}
              search={searchQuery}
            />
          ) : selectedView?.layout === "list" ? (
            <ListView
              rows={displayRows}
              cardFields={cardFieldIds}
              cardEdit={cardEdit}
              properties={database?.properties ?? EMPTY_PROPERTIES}
              relationTitles={relationTitles}
              loading={activeHost?.status === "loading"}
              error={activeHost?.error}
              hasNextPage={Boolean(activeHost?.nextCursor)}
              onLoadNextPage={loadNextPage}
              onRetry={retry}
              onRowSelect={openRow}
              rowMenu={rowMenu}
              rowReorder={rowReorder}
              onCreateCard={
                onCreateRowAvailable(isDatabaseLocked, vaultGeneration)
                  ? () => openRowDialog({ kind: "default" })
                  : undefined
              }
            />
          ) : selectedView?.layout === "gallery" && boardGroupProperty ? (
            <GalleryLanesView
              databaseId={databaseId}
              groupProperty={boardGroupProperty}
              properties={database?.properties ?? EMPTY_PROPERTIES}
              relationTitles={relationTitles}
              cardFields={cardFieldIds}
              cardEdit={cardEdit}
              cardSize={viewSettings.cardSize}
              coverVisible={viewSettings.coverVisible}
              vaultGeneration={vaultGeneration}
              filter={queryFilter}
              sorts={querySorts}
              search={searchQuery}
              enabled={boardEnabled}
              onRowSelect={openRow}
              rowMenu={rowMenu}
              colorColumns={viewSettings.colorColumns}
              groupDisplay={groupDisplay}
              onCreateCard={
                onCreateRowAvailable(isDatabaseLocked, vaultGeneration)
                  ? openRowDialogInLane
                  : undefined
              }
            />
          ) : selectedView?.layout === "gallery" ? (
            <GalleryView
              rows={displayRows}
              cardFields={cardFieldIds}
              cardEdit={cardEdit}
              cardSize={viewSettings.cardSize}
              coverVisible={viewSettings.coverVisible}
              databaseId={databaseId}
              vaultGeneration={vaultGeneration}
              properties={database?.properties ?? EMPTY_PROPERTIES}
              relationTitles={relationTitles}
              loading={activeHost?.status === "loading"}
              error={activeHost?.error}
              hasNextPage={Boolean(activeHost?.nextCursor)}
              onLoadNextPage={loadNextPage}
              onRetry={retry}
              onRowSelect={openRow}
              rowMenu={rowMenu}
              rowReorder={rowReorder}
              onCreateCard={
                onCreateRowAvailable(isDatabaseLocked, vaultGeneration)
                  ? () => openRowDialog({ kind: "default" })
                  : undefined
              }
            />
          ) : selectedView?.layout === "board" ? (
            boardGroupProperty ? (
              <BoardLanesView
                databaseId={databaseId}
                groupProperty={boardGroupProperty}
                properties={database?.properties ?? EMPTY_PROPERTIES}
                relationTitles={relationTitles}
                cardFields={cardFieldIds}
                cardEdit={cardEdit}
                filter={queryFilter}
                sorts={querySorts}
                search={searchQuery}
                enabled={boardEnabled}
                onRowSelect={openRow}
                onMoveRow={moveRowToGroup}
                colorColumns={viewSettings.colorColumns}
                groupDisplay={groupDisplay}
                onCreateCard={
                  onCreateRowAvailable(isDatabaseLocked, vaultGeneration)
                    ? openRowDialogInLane
                    : undefined
                }
              />
            ) : (
              // The view's surface lays its child out in a row: the prompt stands above the board
              // in a column of its own, not beside it as a full-height column.
              <div className="flex min-h-0 min-w-0 flex-1 flex-col">
                {!groupField && (
                  <BoardGroupPrompt
                    candidates={(database?.properties ?? EMPTY_PROPERTIES).filter(
                      (property) =>
                        isOptionProperty(property.propertyType) &&
                        property.propertyType !== "multiSelect",
                    )}
                    disabled={isDatabaseLocked}
                    onPick={(groupBy) => updateViewSettings({ groupBy })}
                  />
                )}
                <BoardView
                  rows={displayRows}
                  cardFields={cardFieldIds}
                  cardEdit={cardEdit}
                  properties={database?.properties ?? EMPTY_PROPERTIES}
                  relationTitles={relationTitles}
                  groupField={groupField}
                  loading={activeHost?.status === "loading"}
                  error={activeHost?.error}
                  hasNextPage={Boolean(activeHost?.nextCursor)}
                  onLoadNextPage={loadNextPage}
                  onRetry={retry}
                  onRowSelect={openRow}
                  onMoveRow={moveRowToGroup}
                  onCreateCard={
                    onCreateRowAvailable(isDatabaseLocked, vaultGeneration)
                      ? () => openRowDialog({ kind: "default" })
                      : undefined
                  }
                />
              </div>
            )
          ) : (
            <TableView
              databaseId={databaseId}
              rows={displayRows}
              properties={database?.properties ?? EMPTY_PROPERTIES}
              databases={databases}
              onOpenNote={handleOpenNote}
              onCreateRelationRow={handleCreateRelationRow}
              titleColumnName={titleColumnName ?? t("databaseTable.title")}
              onTitleColumnNameChange={onTitleColumnNameChange}
              onRenameProperty={
                onRenameProperty ??
                (!isDatabaseLocked && vaultGeneration !== null ? persistPropertyName : undefined)
              }
              onChangePropertyType={
                isDatabaseLocked || vaultGeneration === null ? undefined : persistPropertyType
              }
              computedErrors={computedErrors}
              renderPropertySettings={renderPropertySettings}
              onRenameRow={readOnly ? undefined : onRenameRow}
              openOnTitleTap={readOnly}
              filteredFieldKeys={filteredFieldKeys}
              onFilterColumn={(key) => {
                setRequestedFilterField(key)
                setQueryPanel("filter")
              }}
              sortValue={sortValue}
              onSortValueChange={setSortValue}
              pendingCells={pendingCells}
              cellErrors={cellErrors}
              onCellCommit={readOnly ? undefined : commitCell}
              onDeleteProperty={
                isDatabaseLocked || vaultGeneration === null ? undefined : deleteProperty
              }
              loading={activeHost?.status === "loading"}
              error={activeHost?.error}
              hasNextPage={Boolean(activeHost?.nextCursor)}
              onLoadNextPage={loadNextPage}
              onRetry={retry}
              onRowSelect={openRow}
              openMode={viewSettings.openMode}
              openRowId={openRowId}
              rowMenu={rowMenu}
              rowReorder={rowReorder}
              onDeleteRows={readOnly ? undefined : deleteRows}
              onAddProperty={
                isDatabaseLocked
                  ? undefined
                  : (beforePropertyId) => {
                      setMutationError(null)
                      setPropertyInsertBeforeId(beforePropertyId)
                      setRelationTargetDatabaseId(databaseId)
                      setPropertyDialogOpen(true)
                    }
              }
              onCreateRow={
                onCreateRowAvailable(isDatabaseLocked, vaultGeneration)
                  ? () => openRowDialog({ kind: "default" })
                  : undefined
              }
              newPageLabel={t("databaseWorkspace.newPage")}
              savedSettings={tableSavedSettings}
              onSavedSettingsChange={updateViewSettings}
              hiddenPropertyIds={activeHiddenPropertyIds}
              onHiddenPropertyIdsChange={(next) => {
                if (activeView) {
                  setViewHiddenPropertyIds(activeView.viewId, next)
                }
              }}
            />
          )}
        </motion.div>
      </div>
    </div>
  )
}

function onCreateRowAvailable(locked: boolean | undefined, generation: number | null) {
  return !locked && generation !== null
}
