import { Spinner } from "@/components/ui/primitives"
import { IconButton, MotionIconButton } from "@/components/ui/icon-button"
import type { RenameOutcome } from "../file-actions/rename-outcome"
import * as React from "react"
import { motion } from "motion/react"
import { motionTransition, motionTransitions } from "@/lib/motion-config"
import { AlertTriangle, Eye, EyeOff, MoreHorizontal, Plus, RotateCcw, Type } from "lucide-react"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import type { DatabasePropertySummary, DatabaseRow, DatabaseSummary } from "@/lib/storage"
import { DatabaseCell } from "./database-cell"
import { OpenModeIcon } from "./open-mode-icon"
import { IconValue } from "../icon-value"
import { useViewStateStore } from "../use-view-state-store"
import { databasePropertyIconKey } from "./property-icon"
import { PropertyTypeIcon as PropertyIcon } from "./property-type-icon"
import { PageIcon } from "./page-icon"
import { RowGrab, type RowMenuModel } from "./row-menu"
import { useRowContextMenu } from "./use-row-context-menu"
import { RowCheckbox, RowSelectionBar } from "./row-selection"
import { useRowSelection } from "./use-row-selection"
import { RowTitleEditor } from "./row-title-editor"
import type { RowDropPlacement } from "./row-order"
import { useRowReorder } from "./layouts/use-row-reorder"
import { dragShift, dragTarget } from "./row-drag-layout"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { PropertyHeaderMenu } from "./property-header-menu"
import { useEditorSurfaceProfile } from "../editor/editor-surface-profile"
import { useTableVirtualRange } from "./use-table-virtual-range"
import {
  ACTION_COLUMN_WIDTH,
  ACTION_COLUMN_WIDTH_PX,
  canFilterType,
  DEFAULT_ROW_HEIGHT,
  defaultPropertyWidths,
  defaultTitleWidth,
  FREEZE_COLUMNS_AVAILABLE,
  GUTTER_WIDTH,
  MIN_PROPERTY_WIDTH,
  MIN_TITLE_WIDTH,
  WRAPPED_ROW_HEIGHT,
} from "./table-columns"

export { PropertyHeaderMenu }

interface TableSavedSettings {
  widths: Record<string, number>
  wrapped: string[]
  frozenKey: string | null
}

export interface TableSettingsPatch {
  widths?: Record<string, number>
  wrapped?: string[]
  frozenKey?: string | null
}

interface TableViewProps {
  databaseId: string
  rows: DatabaseRow[]
  loading: boolean
  error: string | null
  hasNextPage: boolean
  onLoadNextPage: () => void
  onRetry: () => void
  onRowSelect?: (row: DatabaseRow) => void
  /** Active view's open mode, reflected in the row hover open icon. */
  openMode?: string
  /** Row currently open in side/center peek so its button can toggle it closed. */
  openRowId?: string | null
  properties: DatabasePropertySummary[]
  pendingCells?: Set<string>
  cellErrors?: Record<string, string>
  onCellCommit?: (
    row: DatabaseRow,
    property: DatabasePropertySummary,
    valueJson?: string,
  ) => Promise<void>
  onAddProperty?: (beforePropertyId?: string) => void
  onDeleteProperty?: (propertyId: string) => Promise<void> | void
  onCreateRow?: () => void
  newPageLabel?: string
  titleColumnName?: string
  onTitleColumnNameChange?: (name: string) => void
  onRenameRow?: (rowId: string, name: string) => Promise<RenameOutcome | void> | void
  /** Phone: the hover-only open button cannot be reached by touch, so the title opens the record. */
  openOnTitleTap?: boolean
  onRenameProperty?: (propertyId: string, name: string) => Promise<void> | void
  onChangePropertyType?: (propertyId: string, propertyType: string) => Promise<void> | void
  /** The settings of a property (options, formats, ...) for its menu; `null` when it has none. */
  renderPropertySettings?: (property: DatabasePropertySummary) => React.ReactNode
  /** First calculation failure per computed kind, for cells that have no value. */
  computedErrors?: Partial<Record<"formula" | "rollup", string>>
  /** Columns that currently have a saved filter (for the header indicator). */
  filteredFieldKeys?: Set<string>
  /** The header's "Filter" action: opens the view's filter editor on this column. */
  onFilterColumn?: (fieldKey: string) => void
  sortValue?: { key: string; direction: "asc" | "desc" } | null
  onSortValueChange?: (value: { key: string; direction: "asc" | "desc" } | null) => void
  hiddenPropertyIds?: Set<string>
  onHiddenPropertyIdsChange?: (hiddenPropertyIds: Set<string>) => void
  /** Persisted layout of this view; local state follows it and reports user changes. */
  savedSettings?: TableSavedSettings
  onSavedSettingsChange?: (patch: TableSettingsPatch) => void
  onOpenNote?: (noteId: string) => void
  databases?: DatabaseSummary[]
  onCreateRelationRow?: (targetDatabaseId: string, title: string) => Promise<string | void>
  /** What the grip of a row can do; without it rows have no grip. */
  rowMenu?: (row: DatabaseRow) => RowMenuModel
  /** Rows can be placed by hand: absent or `enabled: false` leaves the grip as a menu button. */
  rowReorder?: RowReorderConfig
  /** Deletes the ticked rows; the selection bar offers it only with this. */
  onDeleteRows?: (noteIds: string[]) => Promise<void> | void
}

export interface RowReorderConfig {
  enabled: boolean
  onReorder: (rowId: string, overId: string, placement: RowDropPlacement) => void
  /** Moves a row one place up or down (the arrow keys on the grip). */
  onNudge?: (rowId: string, offset: -1 | 1) => void
  /** A drag was tried while a sort decides the order: offer to switch the sort off. */
  onBlockedDrag?: () => void
}

export function TableView({
  databaseId,
  rows,
  loading,
  error,
  hasNextPage,
  onLoadNextPage,
  onRetry,
  onRowSelect,
  openMode = "sidePeek",
  openRowId = null,
  properties,
  pendingCells = new Set(),
  cellErrors = {},
  onCellCommit,
  onAddProperty,
  onDeleteProperty,
  onCreateRow,
  newPageLabel,
  titleColumnName,
  onTitleColumnNameChange,
  onRenameRow,
  openOnTitleTap = false,
  onRenameProperty,
  onChangePropertyType,
  renderPropertySettings,
  computedErrors,
  filteredFieldKeys,
  onFilterColumn,
  sortValue,
  onSortValueChange,
  hiddenPropertyIds: propHiddenPropertyIds,
  onHiddenPropertyIdsChange,
  savedSettings,
  onSavedSettingsChange,
  onOpenNote,
  databases,
  onCreateRelationRow,
  rowMenu,
  rowReorder,
  onDeleteRows,
}: TableViewProps) {
  const { t } = useTranslation()
  // On the phone the headers are plain text: databases are read-only there.
  const readOnly = useEditorSurfaceProfile() === "touch"
  const iconOverrides = useViewStateStore((state) => state.iconOverrides)
  const setIcon = useViewStateStore((state) => state.setIcon)
  const [selectedNoteId, setSelectedNoteId] = React.useState<string | null>(null)
  const [columnWidths, setColumnWidths] = React.useState<Record<string, number>>({})
  const [propertySort, setPropertySort] = React.useState<{
    key: string
    direction: "asc" | "desc"
  } | null>(null)
  const [internalHiddenPropertyIds, setInternalHiddenPropertyIds] = React.useState<Set<string>>(
    new Set(),
  )
  const hiddenPropertyIds = propHiddenPropertyIds ?? internalHiddenPropertyIds
  const hiddenPropertyIdsRef = React.useRef(hiddenPropertyIds)
  hiddenPropertyIdsRef.current = hiddenPropertyIds

  const setHiddenPropertyIds = React.useCallback(
    (updater: Set<string> | ((prev: Set<string>) => Set<string>)) => {
      const current = hiddenPropertyIdsRef.current
      const next = typeof updater === "function" ? updater(current) : updater
      if (
        next === current ||
        (next.size === current.size && [...next].every((id) => current.has(id)))
      ) {
        return
      }
      if (onHiddenPropertyIdsChange) {
        hiddenPropertyIdsRef.current = next
        onHiddenPropertyIdsChange(next)
      } else {
        hiddenPropertyIdsRef.current = next
        setInternalHiddenPropertyIds(next)
      }
    },
    [onHiddenPropertyIdsChange],
  )
  const [wrappedPropertyIds, setWrappedPropertyIds] = React.useState<Set<string>>(new Set())
  const [frozenColumnKey, setFrozenColumnKey] = React.useState<string | null>(null)
  const columnWidthsRef = React.useRef(columnWidths)
  columnWidthsRef.current = columnWidths
  const savedSettingsKey = savedSettings ? JSON.stringify(savedSettings) : null
  React.useEffect(() => {
    if (!savedSettingsKey) return
    const saved = JSON.parse(savedSettingsKey) as TableSavedSettings
    setColumnWidths((current) => ({ ...current, ...saved.widths }))
    setWrappedPropertyIds(new Set(saved.wrapped))
    setFrozenColumnKey(FREEZE_COLUMNS_AVAILABLE ? saved.frozenKey : null)
  }, [savedSettingsKey])
  const persistSettings = React.useCallback(
    (patch: TableSettingsPatch) => onSavedSettingsChange?.(patch),
    [onSavedSettingsChange],
  )
  const initializedWidthKeys = React.useRef(new Set<string>())
  // Recomputed only when the loaded rows or the schema change, not on each render or scroll step.
  const defaultWidths = React.useMemo(
    () => defaultPropertyWidths(properties, rows),
    [properties, rows],
  )
  const defaultWidthOf = (property: DatabasePropertySummary) =>
    defaultWidths.get(property.propertyId) ?? 160
  const resizeRef = React.useRef<{ key: string; startX: number; startWidth: number } | null>(null)
  const nextPagePendingRef = React.useRef(false)
  const lastPageTriggerRef = React.useRef(0)

  const updateSortValue = React.useCallback(
    (value: { key: string; direction: "asc" | "desc" } | null) => {
      setPropertySort(value)
      onSortValueChange?.(value)
    },
    [onSortValueChange],
  )

  React.useEffect(() => {
    if (sortValue !== undefined) setPropertySort(sortValue)
  }, [sortValue])

  React.useEffect(() => {
    setColumnWidths((current) => {
      const next = { ...current }
      let changed = false
      if (!next.title && rows.length > 0) {
        next.title = defaultTitleWidth(rows)
        changed = true
      }
      properties.forEach((property) => {
        const key = property.propertyId
        const defaultWidth = defaultWidths.get(key) ?? 160
        if (!initializedWidthKeys.current.has(key)) {
          if (!next[key] || next[key] === 320) {
            next[key] = defaultWidth
            changed = true
          }
          initializedWidthKeys.current.add(key)
        }
      })
      return changed ? next : current
    })
  }, [properties, rows, defaultWidths])

  React.useEffect(() => {
    // An empty schema is "not loaded yet", not "all properties were deleted".
    if (properties.length === 0) return
    const available = new Set(properties.map((property) => property.propertyId))
    setHiddenPropertyIds((current) => {
      const next = new Set([...current].filter((id) => available.has(id)))
      return next.size === current.size ? current : next
    })
    setWrappedPropertyIds((current) => {
      const next = new Set([...current].filter((id) => available.has(id)))
      return next.size === current.size ? current : next
    })
    setPropertySort((current) => {
      const next =
        current && current.key !== "title" && !available.has(current.key) ? null : current
      if (next !== current) onSortValueChange?.(next)
      return next
    })
    setFrozenColumnKey((current) =>
      current && current !== "title" && !available.has(current) ? null : current,
    )
  }, [onSortValueChange, properties, setHiddenPropertyIds])

  React.useEffect(() => {
    const move = (event: PointerEvent) => {
      const resizing = resizeRef.current
      if (!resizing) return
      setColumnWidths((current) => ({
        ...current,
        [resizing.key]: Math.max(
          resizing.key === "title" ? MIN_TITLE_WIDTH : MIN_PROPERTY_WIDTH,
          resizing.startWidth + event.clientX - resizing.startX,
        ),
      }))
    }
    const stop = () => {
      const resized = resizeRef.current
      if (resized) {
        const width = columnWidthsRef.current[resized.key]
        if (width !== undefined && width !== resized.startWidth) {
          persistSettings({ widths: { [resized.key]: width } })
        }
      }
      resizeRef.current = null
      document.body.style.cursor = ""
      document.body.style.userSelect = ""
    }
    window.addEventListener("pointermove", move)
    window.addEventListener("pointerup", stop)
    return () => {
      window.removeEventListener("pointermove", move)
      window.removeEventListener("pointerup", stop)
    }
  }, [persistSettings])

  const visibleProperties = properties.filter(
    (property) => !hiddenPropertyIds.has(property.propertyId),
  )
  // The backend owns filtering and sorting. This array is intentionally a
  // direct projection of the loaded page so large databases are never
  // silently filtered or reordered only in the renderer.
  const tableRows = rows
  const rowHeight = visibleProperties.some((property) =>
    wrappedPropertyIds.has(property.propertyId),
  )
    ? WRAPPED_ROW_HEIGHT
    : DEFAULT_ROW_HEIGHT
  const { viewportRef, scrollTopRef, visibleRange, scheduleRangeUpdate } = useTableVirtualRange({
    rowCount: tableRows.length,
    rowHeight,
  })
  // The rows have one height, so the row under the pointer follows from the pointer alone, and the
  // lifted row can be dragged anywhere over the table, not only along its grip.
  const dragLayout = React.useRef({ rowIds: [] as string[], rowHeight: 0, headerHeight: 0 })
  const reorder = useRowReorder({
    scrollRef: viewportRef,
    axis: "list",
    onDrop: (rowId, overId, placement) => rowReorder?.onReorder(rowId, overId, placement),
    hitTest: (_x, y, rowId) => {
      const area = viewportRef.current
      if (!area) return null
      const { rowIds, rowHeight, headerHeight } = dragLayout.current
      const offset = y - area.getBoundingClientRect().top - headerHeight + area.scrollTop
      return dragTarget(rowIds, rowId, Math.floor(offset / rowHeight))
    },
  })
  const dragFrom = reorder.drag ? tableRows.findIndex((r) => r.noteId === reorder.drag?.rowId) : -1
  const dragTo = reorder.drag?.overId
    ? tableRows.findIndex((r) => r.noteId === reorder.drag?.overId)
    : dragFrom
  const reorderEnabled = Boolean(rowReorder?.enabled)
  // The grip and the checkbox hang in the margin left of the table, outside its surface.
  const hasGutter = Boolean(rowMenu)
  const headerRef = React.useRef<HTMLDivElement>(null)
  const gutterRowsRef = React.useRef<HTMLDivElement>(null)
  const gutterRef = React.useRef<HTMLDivElement>(null)
  const [headerHeight, setHeaderHeight] = React.useState(36)
  // Where each row sits while one is lifted: the lifted row follows the pointer up and down, the
  // rows it passes make room. `instant` after the drop, so the new order does not slide twice.
  const rowShift = (index: number) => {
    if (dragFrom === -1) return { y: 0, instant: true }
    const lifted = index === dragFrom
    const y = dragShift({
      index,
      from: dragFrom,
      to: dragTo,
      count: tableRows.length,
      step: rowHeight,
      pointerDelta: reorder.drag
        ? reorder.drag.y - reorder.drag.startY + reorder.drag.scrollDelta
        : 0,
    })
    return { y, instant: lifted }
  }
  const [hoveredRowId, setHoveredRowId] = React.useState<string | null>(null)
  const [headerHovered, setHeaderHovered] = React.useState(false)
  const selection = useRowSelection(tableRows)
  const contextMenu = useRowContextMenu({ rows: tableRows, rowMenu })
  dragLayout.current = { rowIds: tableRows.map((r) => r.noteId), rowHeight, headerHeight }
  React.useEffect(() => {
    if (!loading) nextPagePendingRef.current = false
  }, [loading])
  const first = visibleRange.first
  const last = visibleRange.last
  const visibleRows = tableRows.slice(first, last)
  const titleColumnWidth = columnWidths.title ?? defaultTitleWidth(rows)
  const titleColumn = `${titleColumnWidth}px`
  const gridTemplateColumns = [
    titleColumn,
    ...visibleProperties.map(
      (property) => `${columnWidths[property.propertyId] ?? defaultWidthOf(property)}px`,
    ),
    ACTION_COLUMN_WIDTH,
  ].join(" ")
  const totalTableWidth = React.useMemo(() => {
    let total = titleColumnWidth
    for (const property of visibleProperties) {
      total += columnWidths[property.propertyId] ?? defaultWidths.get(property.propertyId) ?? 160
    }
    total += ACTION_COLUMN_WIDTH_PX
    return total
  }, [titleColumnWidth, visibleProperties, columnWidths, defaultWidths])
  const tableWidthStyle = React.useMemo<React.CSSProperties>(
    () => ({
      width: "max-content",
      minWidth: `max(100%, ${totalTableWidth}px)`,
    }),
    [totalTableWidth],
  )
  const frozenThroughIndex =
    frozenColumnKey === "title"
      ? -1
      : visibleProperties.findIndex((property) => property.propertyId === frozenColumnKey)
  const hasFrozenColumns = frozenColumnKey === "title" || frozenThroughIndex >= 0
  const frozenLeftByProperty = new Map<string, number>()
  let frozenLeft = titleColumnWidth
  visibleProperties.forEach((property) => {
    frozenLeftByProperty.set(property.propertyId, frozenLeft)
    frozenLeft += columnWidths[property.propertyId] ?? defaultWidthOf(property)
  })
  const startResize = (event: React.PointerEvent, key: string) => {
    event.preventDefault()
    event.stopPropagation()
    const currentWidth =
      columnWidths[key] ??
      (key === "title"
        ? titleColumnWidth
        : visibleProperties.find((p) => p.propertyId === key)
          ? defaultWidthOf(visibleProperties.find((p) => p.propertyId === key)!)
          : MIN_PROPERTY_WIDTH)
    resizeRef.current = {
      key,
      startX: event.clientX,
      startWidth: currentWidth,
    }
    document.body.style.cursor = "col-resize"
    document.body.style.userSelect = "none"
  }

  function handleScroll(event: React.UIEvent<HTMLDivElement>) {
    const element = event.currentTarget
    scrollTopRef.current = element.scrollTop
    if (gutterRowsRef.current) {
      gutterRowsRef.current.style.transform = `translateY(${-element.scrollTop}px)`
    }
    if (gutterRef.current) {
      gutterRef.current.style.transform = `translateX(${-element.scrollLeft}px)`
    }
    scheduleRangeUpdate()
    const now = Date.now()
    if (
      hasNextPage &&
      !loading &&
      !nextPagePendingRef.current &&
      now - lastPageTriggerRef.current >= 350 &&
      element.scrollHeight > element.clientHeight &&
      element.scrollTop > 0 &&
      element.scrollTop + element.clientHeight >= element.scrollHeight - 240
    ) {
      nextPagePendingRef.current = true
      lastPageTriggerRef.current = now
      onLoadNextPage()
    }
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (tableRows.length === 0) return
    const currentIndex = Math.max(
      0,
      tableRows.findIndex((row) => row.noteId === selectedNoteId),
    )
    const nextIndex = (() => {
      if (event.key === "ArrowDown") return Math.min(tableRows.length - 1, currentIndex + 1)
      if (event.key === "ArrowUp") return Math.max(0, currentIndex - 1)
      if (event.key === "Home") return 0
      if (event.key === "End") return tableRows.length - 1
      return null
    })()
    if (nextIndex === null) return
    event.preventDefault()
    setSelectedNoteId(tableRows[nextIndex].noteId)
    viewportRef.current?.scrollTo({ top: nextIndex * rowHeight, behavior: "auto" })
  }

  React.useEffect(() => {
    const element = viewportRef.current
    if (!element) return

    const handleWheel = (event: WheelEvent) => {
      if (Math.abs(event.deltaX) > 0) return

      const canScrollHorizontally = element.scrollWidth > element.clientWidth + 1
      if (!canScrollHorizontally) return

      const canScrollVertically = element.scrollHeight > element.clientHeight + 1
      const target = event.target as HTMLElement | null
      const isOverHeader = Boolean(target?.closest('[role="row"]')?.classList.contains("sticky"))

      if (event.shiftKey || !canScrollVertically || isOverHeader) {
        if (event.deltaY !== 0) {
          element.scrollLeft += event.deltaY
          event.preventDefault()
        }
      }
    }

    element.addEventListener("wheel", handleWheel, { passive: false })
    return () => {
      element.removeEventListener("wheel", handleWheel)
    }
  }, [viewportRef])

  React.useLayoutEffect(() => {
    const height = headerRef.current?.offsetHeight
    if (height) setHeaderHeight(height)
  }, [visibleProperties.length, rowHeight])
  // The margin beside the table is not part of any row, so the row under the pointer is worked
  // out from its height; the same code serves the table and the margin.
  function trackHover(event: React.PointerEvent) {
    const bounds = viewportRef.current?.getBoundingClientRect()
    if (!bounds) return
    const y = event.clientY - bounds.top - headerHeight + scrollTopRef.current
    const id = y < 0 ? null : (tableRows[Math.floor(y / rowHeight)]?.noteId ?? null)
    setHoveredRowId((current) => (current === id ? current : id))
    // The select-all checkbox shows while the pointer is on the header line.
    const inHeader = y < 0 && event.clientY >= bounds.top
    setHeaderHovered((current) => (current === inHeader ? current : inHeader))
  }

  return (
    <div
      className="relative min-h-0 min-w-0 flex flex-1 flex-col"
      onPointerMove={hasGutter ? trackHover : undefined}
      onPointerLeave={
        hasGutter
          ? () => {
              setHeaderHovered(false)
              setHoveredRowId(null)
            }
          : undefined
      }
    >
      {hasGutter && (
        <div
          ref={gutterRef}
          // Beside the table: outside this view normally, inside the scroller's inset at full
          // width, where it follows the table as it scrolls sideways.
          className="pointer-events-none absolute bottom-0 top-0 z-20"
          style={{
            width: GUTTER_WIDTH,
            left: `calc(var(--amby-db-inset, 0px) - ${GUTTER_WIDTH}px)`,
          }}
        >
          <div
            className="pointer-events-auto absolute inset-x-0 top-0 flex items-center justify-end pr-1.5"
            style={{ height: headerHeight }}
          >
            {tableRows.length > 0 && (
              <RowCheckbox
                checked={selection.allSelected}
                onToggle={selection.toggleAll}
                label={t("databaseRowMenu.selectAll")}
                className={cn(!headerHovered && selection.selected.size === 0 && "opacity-0")}
              />
            )}
          </div>
          <div
            className="absolute inset-x-0 bottom-0 overflow-hidden"
            style={{ top: headerHeight }}
          >
            <div
              ref={gutterRowsRef}
              className="relative"
              style={{
                height: tableRows.length * rowHeight,
                transform: `translateY(${-scrollTopRef.current}px)`,
              }}
            >
              <div className="absolute inset-x-0" style={{ top: first * rowHeight }}>
                {visibleRows.map((row, offset) => {
                  const hovered = hoveredRowId === row.noteId || reorder.drag?.rowId === row.noteId
                  const shift = rowShift(first + offset)
                  return (
                    <motion.div
                      key={row.noteId}
                      initial={false}
                      animate={{ y: shift.y }}
                      transition={motionTransition(
                        shift.instant ? motionTransitions.instant : motionTransitions.reorder,
                      )}
                      className="pointer-events-auto relative flex items-center justify-end gap-1 pr-1.5"
                      style={{
                        height: rowHeight,
                        zIndex: shift.instant && dragFrom === first + offset ? 5 : 0,
                      }}
                    >
                      <RowGrab
                        row={row}
                        menu={rowMenu!(row)}
                        reorderEnabled={reorderEnabled}
                        onPress={reorder.begin}
                        liftTo={() =>
                          viewportRef.current?.querySelector<HTMLElement>(
                            `[data-reorder-id="${row.noteId}"]`,
                          ) ?? null
                        }
                        onNudge={
                          rowReorder?.onNudge
                            ? (step) => rowReorder.onNudge?.(row.noteId, step)
                            : undefined
                        }
                        onBlockedDrag={rowReorder?.onBlockedDrag}
                        faded={!hovered}
                      />
                      <RowCheckbox
                        checked={selection.selected.has(row.noteId)}
                        onToggle={() => selection.toggle(row.noteId)}
                        label={t("databaseRowMenu.selectRow")}
                        className={cn(!hovered && selection.selected.size === 0 && "opacity-0")}
                      />
                    </motion.div>
                  )
                })}
              </div>
            </div>
          </div>
        </div>
      )}
      <div
        ref={viewportRef}
        role="grid"
        aria-rowcount={tableRows.length}
        aria-colcount={visibleProperties.length + 3}
        tabIndex={0}
        className="min-h-0 flex-1 overflow-x-auto overflow-y-auto outline-hidden amby-table-scroll"
        onScroll={handleScroll}
        onKeyDown={handleKeyDown}
      >
        {/* The inset scrolls with the table (Notion-like full width; right clearance keeps the
            last column and its add control clear of the vertical scrollbar in normal width too). */}
        <div
          className="w-max min-w-full"
          style={{
            paddingInlineStart: "var(--amby-db-inset, 0px)",
            paddingInlineEnd: "max(var(--amby-db-inset, 0px), 1.25rem)",
            paddingBottom: "var(--amby-db-bottom, 0px)",
          }}
        >
          <div style={tableWidthStyle}>
            <div
              ref={headerRef}
              role="row"
              className="database-table-header sticky top-0 z-10 grid border-b border-line bg-editor-bg text-xs font-medium text-fg-muted"
              style={{ gridTemplateColumns, ...tableWidthStyle }}
            >
              <div
                role="columnheader"
                className={cn(
                  "relative flex h-full min-w-0 items-center justify-start p-0 text-left",
                  hasFrozenColumns && "sticky left-0 z-20 bg-editor-bg",
                  frozenColumnKey === "title" && "database-frozen-edge",
                )}
              >
                {onTitleColumnNameChange && !readOnly ? (
                  <PropertyHeaderMenu
                    property={{
                      propertyId: "title",
                      name: titleColumnName ?? t("databaseTable.title"),
                      propertyType: "text",
                      configJson: "{}",
                      options: [],
                    }}
                    onRename={onTitleColumnNameChange}
                    filterActive={Boolean(filteredFieldKeys?.has("title"))}
                    sortDirection={propertySort?.key === "title" ? propertySort.direction : null}
                    isFrozen={frozenColumnKey === "title"}
                    canFilter
                    onFilter={onFilterColumn ? () => onFilterColumn("title") : undefined}
                    onSort={(direction) =>
                      updateSortValue(direction ? { key: "title", direction } : null)
                    }
                    onToggleFreeze={
                      FREEZE_COLUMNS_AVAILABLE
                        ? () => {
                            const next = frozenColumnKey === "title" ? null : "title"
                            setFrozenColumnKey(next)
                            persistSettings({ frozenKey: next })
                          }
                        : undefined
                    }
                    onInsertRight={
                      onAddProperty ? () => onAddProperty(properties[0]?.propertyId) : undefined
                    }
                  />
                ) : (
                  <div className="flex h-full min-w-0 w-full flex-1 cursor-default items-center gap-2 px-2 py-1.5">
                    <Type className="size-3.5 shrink-0 text-fg-muted" />
                    <span className="truncate">{titleColumnName ?? t("databaseTable.title")}</span>
                  </div>
                )}
                {!readOnly && (
                  <span
                    role="separator"
                    aria-orientation="vertical"
                    className="group/resizer absolute -right-1.5 top-0 z-30 flex h-full w-3 cursor-col-resize select-none items-center justify-center"
                    onPointerDown={(event) => {
                      try {
                        event.currentTarget.setPointerCapture(event.pointerId)
                      } catch {
                        // Ignore pointer capture errors in test/synthetic environments
                      }
                      startResize(event, "title")
                    }}
                    onPointerUp={(event) => {
                      if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
                        event.currentTarget.releasePointerCapture(event.pointerId)
                      }
                    }}
                  >
                    <span className="h-full w-px bg-line group-hover/resizer:w-0.5 group-hover/resizer:bg-accent" />
                  </span>
                )}
              </div>
              {visibleProperties.map((property, propertyIndex) => {
                const frozen = hasFrozenColumns && propertyIndex <= frozenThroughIndex
                return (
                  <div
                    key={property.propertyId}
                    role="columnheader"
                    className={cn(
                      "relative flex h-full min-w-0 items-center p-0",
                      frozen && "sticky z-20 bg-editor-bg",
                      frozenColumnKey === property.propertyId && "database-frozen-edge",
                    )}
                    style={
                      frozen ? { left: frozenLeftByProperty.get(property.propertyId) } : undefined
                    }
                    title={property.propertyType}
                  >
                    {onRenameProperty && !readOnly ? (
                      <PropertyHeaderMenu
                        property={property}
                        iconValue={
                          iconOverrides[databasePropertyIconKey(databaseId, property.propertyId)]
                        }
                        onIconChange={(icon) =>
                          setIcon(databasePropertyIconKey(databaseId, property.propertyId), icon)
                        }
                        onRename={(name) => onRenameProperty(property.propertyId, name)}
                        onChangeType={
                          onChangePropertyType
                            ? (propertyType) =>
                                onChangePropertyType(property.propertyId, propertyType)
                            : undefined
                        }
                        settingsEditor={renderPropertySettings?.(property)}
                        filterActive={Boolean(filteredFieldKeys?.has(property.propertyId))}
                        sortDirection={
                          propertySort?.key === property.propertyId ? propertySort.direction : null
                        }
                        isFrozen={frozenColumnKey === property.propertyId}
                        isWrapped={wrappedPropertyIds.has(property.propertyId)}
                        canWrap={
                          property.propertyType === "text" || property.propertyType === "url"
                        }
                        canFilter={canFilterType(property.propertyType)}
                        onFilter={
                          onFilterColumn && canFilterType(property.propertyType)
                            ? () => onFilterColumn(property.propertyId)
                            : undefined
                        }
                        onSort={
                          [
                            "text",
                            "url",
                            "number",
                            "date",
                            "checkbox",
                            "select",
                            "status",
                          ].includes(property.propertyType)
                            ? (direction) =>
                                updateSortValue(
                                  direction ? { key: property.propertyId, direction } : null,
                                )
                            : undefined
                        }
                        onToggleFreeze={
                          FREEZE_COLUMNS_AVAILABLE
                            ? () => {
                                const next =
                                  frozenColumnKey === property.propertyId
                                    ? null
                                    : property.propertyId
                                setFrozenColumnKey(next)
                                persistSettings({ frozenKey: next })
                              }
                            : undefined
                        }
                        onHide={() => {
                          setHiddenPropertyIds((current) =>
                            new Set(current).add(property.propertyId),
                          )
                          if (propertySort?.key === property.propertyId) updateSortValue(null)
                          if (frozenColumnKey === property.propertyId) {
                            setFrozenColumnKey(null)
                            persistSettings({ frozenKey: null })
                          }
                        }}
                        onToggleWrap={() => {
                          const next = new Set(wrappedPropertyIds)
                          if (next.has(property.propertyId)) next.delete(property.propertyId)
                          else next.add(property.propertyId)
                          setWrappedPropertyIds(next)
                          persistSettings({ wrapped: [...next] })
                        }}
                        onInsertLeft={
                          onAddProperty ? () => onAddProperty(property.propertyId) : undefined
                        }
                        onInsertRight={
                          onAddProperty
                            ? () => onAddProperty(properties[propertyIndex + 1]?.propertyId)
                            : undefined
                        }
                        onDelete={
                          onDeleteProperty ? () => onDeleteProperty(property.propertyId) : undefined
                        }
                      />
                    ) : (
                      <div className="flex h-full min-w-0 w-full flex-1 items-center gap-2 px-2 py-1.5">
                        <IconValue
                          value={
                            iconOverrides[databasePropertyIconKey(databaseId, property.propertyId)]
                          }
                          fallback={<PropertyIcon type={property.propertyType} />}
                          className="size-3.5 shrink-0"
                        />
                        <span className="truncate">{property.name}</span>
                      </div>
                    )}
                    {!readOnly && (
                      <span
                        role="separator"
                        aria-orientation="vertical"
                        className="group/resizer absolute -right-1.5 top-0 z-30 flex h-full w-3 cursor-col-resize select-none items-center justify-center"
                        onPointerDown={(event) => {
                          try {
                            event.currentTarget.setPointerCapture(event.pointerId)
                          } catch {
                            // Ignore pointer capture errors in test/synthetic environments
                          }
                          startResize(event, property.propertyId)
                        }}
                        onPointerUp={(event) => {
                          if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
                            event.currentTarget.releasePointerCapture(event.pointerId)
                          }
                        }}
                      >
                        <span className="h-full w-px bg-line group-hover/resizer:w-0.5 group-hover/resizer:bg-accent" />
                      </span>
                    )}
                  </div>
                )
              })}
              {!readOnly && (
                <div role="columnheader" className="flex items-center justify-center gap-0.5 px-1">
                  <IconButton
                    size="icon-xs"
                    label={t("databaseWorkspace.addProperty")}
                    onClick={() => onAddProperty?.()}
                  >
                    <Plus className="size-3.5" />
                  </IconButton>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <IconButton size="icon-xs" label={t("databaseWorkspace.propertyVisibility")}>
                        <MoreHorizontal className="size-3.5" />
                      </IconButton>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-56 max-h-80 overflow-y-auto">
                      <div className="flex items-center justify-between px-2 py-1.5 text-xs font-medium text-fg-muted">
                        <span>{t("databaseWorkspace.propertyVisibility")}</span>
                        <span>
                          {visibleProperties.length}/{properties.length}
                        </span>
                      </div>
                      {properties.length > 1 && (
                        <>
                          <DropdownMenuItem
                            onSelect={(event) => {
                              event.preventDefault()
                              setHiddenPropertyIds(new Set())
                            }}
                          >
                            <Eye className="size-4" />
                            {t("databaseWorkspace.showAllProperties")}
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onSelect={(event) => {
                              event.preventDefault()
                              setHiddenPropertyIds(new Set(properties.map((p) => p.propertyId)))
                            }}
                          >
                            <EyeOff className="size-4" />
                            {t("databaseWorkspace.hideAllProperties")}
                          </DropdownMenuItem>
                        </>
                      )}
                      <DropdownMenuSeparator />
                      {properties.map((property) => {
                        const isVisible = !hiddenPropertyIds.has(property.propertyId)
                        return (
                          <DropdownMenuItem
                            key={property.propertyId}
                            onSelect={(e) => {
                              e.preventDefault()
                              setHiddenPropertyIds((current) => {
                                const next = new Set(current)
                                if (next.has(property.propertyId)) {
                                  next.delete(property.propertyId)
                                } else {
                                  next.add(property.propertyId)
                                }
                                return next
                              })
                            }}
                            className="flex items-center gap-2"
                          >
                            {isVisible ? (
                              <Eye className="size-4 text-accent shrink-0" />
                            ) : (
                              <EyeOff className="size-4 text-fg-muted shrink-0" />
                            )}
                            <span
                              className={cn(
                                "flex-1 truncate",
                                !isVisible && "text-fg-muted line-through opacity-75",
                              )}
                            >
                              {property.name}
                            </span>
                          </DropdownMenuItem>
                        )
                      })}
                      {onAddProperty && (
                        <>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem onSelect={() => onAddProperty?.()}>
                            <Plus className="size-4" />
                            <span>{t("databaseWorkspace.addProperty")}</span>
                          </DropdownMenuItem>
                        </>
                      )}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              )}
            </div>
            <div
              style={{
                height: tableRows.length * rowHeight,
                position: "relative",
                ...tableWidthStyle,
              }}
            >
              <div
                style={{
                  position: "absolute",
                  top: first * rowHeight,
                  left: 0,
                  ...tableWidthStyle,
                }}
              >
                {visibleRows.map((row, index) => {
                  const shift = rowShift(first + index)
                  const lifted = dragFrom === first + index
                  return (
                    <motion.div
                      key={row.noteId}
                      initial={false}
                      animate={{ y: shift.y }}
                      transition={motionTransition(
                        shift.instant ? motionTransitions.instant : motionTransitions.reorder,
                      )}
                      role="row"
                      aria-rowindex={first + index + 2}
                      aria-selected={selectedNoteId === row.noteId}
                      data-reorder-id={row.noteId}
                      className={cn(
                        "group/row grid border-b border-line/70 text-sm",
                        selection.selected.has(row.noteId) && "database-row-selected",
                        lifted && "database-row-lifted",
                      )}
                      style={{ gridTemplateColumns, height: rowHeight, ...tableWidthStyle }}
                      onContextMenu={(event) => contextMenu.open(event, row)}
                    >
                      <motion.div
                        role="gridcell"
                        initial="rest"
                        whileHover="hover"
                        className={cn(
                          "group relative flex items-center justify-start truncate border-r border-line/60 px-2 text-left font-medium",
                          hasFrozenColumns &&
                            "sticky left-0 z-10 bg-(--database-row-bg,var(--color-editor-bg))",
                          frozenColumnKey === "title" && "database-frozen-edge",
                        )}
                      >
                        <span className="mr-1.5 flex shrink-0 items-center">
                          <PageIcon noteId={row.noteId} editable={Boolean(onRenameRow)} />
                        </span>
                        <RowTitleEditor
                          value={row.title}
                          onCommit={
                            onRenameRow ? (name) => onRenameRow(row.noteId, name) : undefined
                          }
                          onOpen={
                            openOnTitleTap
                              ? () => {
                                  setSelectedNoteId(row.noteId)
                                  onRowSelect?.(row)
                                }
                              : undefined
                          }
                        />
                        {(() => {
                          const isRowOpenInPeek =
                            openRowId === row.noteId &&
                            (openMode === "sidePeek" || openMode === "centerPeek")
                          const openButtonLabel = isRowOpenInPeek
                            ? openMode === "centerPeek"
                              ? t("databaseTable.closeCenterPeek")
                              : t("databaseTable.closeSidePeek")
                            : openMode === "centerPeek"
                              ? t("databaseRowMenu.openCenter")
                              : openMode === "fullPage"
                                ? t("databaseRowMenu.openFullPage")
                                : openMode === "newTab"
                                  ? t("databaseRowMenu.openNewTab")
                                  : t("databaseTable.openSidePeek")
                          return (
                            <MotionIconButton
                              size="icon-xs"
                              label={openButtonLabel}
                              className={cn(
                                "absolute right-1 top-1/2 z-10 -translate-y-1/2 bg-editor-bg opacity-0 shadow-1 group-hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-focus",
                                isRowOpenInPeek && "opacity-100! bg-surface-hover/80 text-fg",
                              )}
                              // Shown at once on hover, never faded: a fading button over the
                              // title is a layer, and Windows thins the title's text while it fades.
                              aria-pressed={isRowOpenInPeek || undefined}
                              onClick={(event) => {
                                event.stopPropagation()
                                setSelectedNoteId(row.noteId)
                                onRowSelect?.(row)
                              }}
                            >
                              <OpenModeIcon mode={openMode} className="size-3.5 text-current" />
                            </MotionIconButton>
                          )
                        })()}
                      </motion.div>
                      {visibleProperties.map((property, propertyIndex) => {
                        const cellKey = `${row.noteId}:${property.propertyId}`
                        const frozen = hasFrozenColumns && propertyIndex <= frozenThroughIndex
                        const targetDbId =
                          property.propertyType === "relation"
                            ? (() => {
                                try {
                                  return (
                                    (
                                      JSON.parse(property.configJson) as {
                                        targetDatabaseId?: string
                                      }
                                    ).targetDatabaseId || ""
                                  )
                                } catch {
                                  return ""
                                }
                              })()
                            : ""
                        const targetDbTitle = targetDbId
                          ? databases?.find((d) => d.databaseId === targetDbId)?.title
                          : undefined

                        return (
                          <div
                            key={cellKey}
                            data-cell-key={cellKey}
                            data-row-id={row.noteId}
                            data-property-id={property.propertyId}
                            className={cn(
                              "h-full min-w-0 border-r border-line/60",
                              frozen && "sticky z-10 bg-(--database-row-bg,var(--color-editor-bg))",
                              frozenColumnKey === property.propertyId && "database-frozen-edge",
                            )}
                            style={
                              frozen
                                ? { left: frozenLeftByProperty.get(property.propertyId) }
                                : undefined
                            }
                            onClick={(event) => event.stopPropagation()}
                          >
                            <DatabaseCell
                              property={property}
                              valuesJson={row.valuesJson}
                              wrap={wrappedPropertyIds.has(property.propertyId)}
                              pending={!onCellCommit || pendingCells.has(cellKey)}
                              error={cellErrors[cellKey]}
                              targetDatabaseTitle={targetDbTitle}
                              computedError={
                                property.propertyType === "formula" ||
                                property.propertyType === "rollup"
                                  ? computedErrors?.[property.propertyType]
                                  : undefined
                              }
                              onCommit={(valueJson) =>
                                onCellCommit?.(row, property, valueJson) ?? Promise.resolve()
                              }
                              onOpenNote={onOpenNote}
                              onCreateRelationRow={
                                onCreateRelationRow && targetDbId
                                  ? (title) => onCreateRelationRow(targetDbId, title)
                                  : undefined
                              }
                            />
                          </div>
                        )
                      })}
                      <div aria-hidden="true" />
                    </motion.div>
                  )
                })}
              </div>
            </div>
            {contextMenu.element}
            {onCreateRow && (
              <div className="flex items-center px-2 py-1.5" style={tableWidthStyle}>
                <Button
                  variant="toolbar"
                  size={null}
                  type="button"
                  className="sticky left-2 z-10 h-auto min-h-8 min-w-0 max-w-full shrink gap-1.5 px-2 py-1 text-left text-xs whitespace-normal hover:bg-surface-hover/60"
                  onClick={onCreateRow}
                >
                  <Plus className="size-3.5" />
                  <span className="min-w-0 wrap-anywhere">
                    {newPageLabel ?? t("databaseWorkspace.newPage")}
                  </span>
                </Button>
              </div>
            )}
            {loading && (
              <div className="sticky left-2 inline-flex items-center gap-2 px-2 py-3 text-xs text-fg-muted">
                <Spinner />
                {t("databaseTable.loading")}
              </div>
            )}
            {error && (
              <div className="border-t border-line">
                <div
                  role="alert"
                  className="sticky left-2 inline-flex items-center gap-2 px-4 py-3 text-xs text-danger"
                >
                  <AlertTriangle className="size-4" />
                  <span>{error}</span>
                  <Button variant="ghost" size="sm" onClick={onRetry}>
                    <RotateCcw className="size-3.5" />
                    {t("databaseTable.retry")}
                  </Button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
      <RowSelectionBar
        top={Math.max((headerHeight - 32) / 2, 0)}
        count={selection.selected.size}
        onClear={selection.clear}
        onDelete={
          onDeleteRows
            ? () => {
                const ids = [...selection.selected]
                selection.clear()
                void onDeleteRows(ids)
              }
            : undefined
        }
      />
    </div>
  )
}
