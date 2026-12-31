"use client"

import * as React from "react"
import { createPortal } from "react-dom"
import { useTranslation } from "react-i18next"
import { FileText } from "lucide-react"
import { AnimatePresence, motion } from "motion/react"
import {
  measureElement as measureElementBox,
  observeElementRect,
  useVirtualizer,
  type Virtualizer,
} from "@tanstack/react-virtual"

import { cn } from "@/lib/utils"
import { motionTransitions } from "@/lib/motion-config"
import {
  flattenVisible,
  ROOT_DROP_TARGET,
  ancestorIds,
  treeBranchGradientColor,
  treeItemHasChildren,
  type SidebarTreeProps,
} from "./tree-types"
import { useSettingsStore } from "../use-settings-store"
import { useViewStateStore } from "../use-view-state-store"
import { TreeNode } from "./tree-row"
import { useHeldTreeItems } from "../database/recovery-hold"
import { useTreeKeyboard } from "./use-tree-keyboard"
import { useTreeDnd } from "./use-tree-dnd"
import { useStableCallback } from "./use-stable-callback"
import { renameFailureText } from "../file-actions/rename-outcome"
import { TreeMessage } from "./tree-message"
import { useTreeMessageStore } from "./use-tree-message-store"
import { findTreeItem } from "../workspace-tree-utils"
import { TreeScrollbar } from "./tree-scrollbar"
import { useScrollMargin } from "./use-scroll-margin"

/**
 * A column that is hidden (a view of the panel covers it) has no size, and every row in it reports
 * a height of 0. Taken at its word, the virtualizer would shrink the rows, shift the scroll to make
 * up for it and come back with a position that no longer matches the column. A row has no height
 * of 0: it keeps the one it had.
 */
function measureRow(
  element: Element,
  entry: ResizeObserverEntry | undefined,
  instance: Virtualizer<HTMLElement, Element>,
): number {
  const size = measureElementBox(element, entry, instance)
  if (size > 0) return size
  const index = instance.indexFromElement(element)
  return (
    instance.itemSizeCache.get(instance.options.getItemKey(index)) ??
    instance.options.estimateSize(index)
  )
}

/** The same for the column itself: a hidden one keeps the size it last had. */
function observeVisibleRect(
  instance: Virtualizer<HTMLElement, Element>,
  report: (rect: { width: number; height: number }) => void,
) {
  return observeElementRect(instance, (rect) => {
    if (rect.width === 0 && rect.height === 0) return
    report(rect)
  })
}

function SidebarTreeView({
  items,
  selectedId,
  onSelect,
  onRename,
  onDelete,
  onDeleteMany,
  onNewFile,
  onNewFolder,
  onNewSketch,
  onNewDatabase,
  onAttachCanvas,
  onAttachSketch,
  onOpenInNewTab,
  onOpenSplitRight,
  onOpenInNewWindow,
  onCloneFile,
  onConvertFolderToNote,
  onOpenInExplorer,
  onMoveItem,
  onReorderItems,
  onSetIcon,
  onContextMenuSelect,
  triggerRenameId,
  favorites,
  onToggleFavorite,
  onAttachLayer,
  supernotesEnabled,
  canCreateDatabaseLayer,
  linkedLayersByDoc,
  canvasEnabled,
  sketchEnabled,
  autoReveal = false,
  scrollElement,
}: SidebarTreeProps) {
  const { t } = useTranslation()
  // Handlers reach the memoized rows with a fixed identity, so a workspace render (a tab
  // switch, a keystroke elsewhere) no longer re-renders every visible row.
  const stableOnSelect = useStableCallback(onSelect)
  const stableOnRename = useStableCallback(onRename)
  const stableOnDelete = useStableCallback(onDelete)
  const stableOnDeleteMany = useStableCallback(onDeleteMany)
  const stableOnNewFile = useStableCallback(onNewFile)
  const stableOnNewFolder = useStableCallback(onNewFolder)
  const stableOnNewSketch = useStableCallback(onNewSketch)
  const stableOnNewDatabase = useStableCallback(onNewDatabase)
  const stableOnAttachCanvas = useStableCallback(onAttachCanvas)
  const stableOnAttachSketch = useStableCallback(onAttachSketch)
  const stableOnOpenInNewTab = useStableCallback(onOpenInNewTab)
  const stableOnOpenSplitRight = useStableCallback(onOpenSplitRight)
  const stableOnOpenInNewWindow = useStableCallback(onOpenInNewWindow)
  const stableOnCloneFile = useStableCallback(onCloneFile)
  const stableOnConvertFolderToNote = useStableCallback(onConvertFolderToNote)
  const stableOnOpenInExplorer = useStableCallback(onOpenInExplorer)
  const stableOnSetIcon = useStableCallback(onSetIcon)
  const stableOnContextMenuSelect = useStableCallback(onContextMenuSelect)
  const stableOnToggleFavorite = useStableCallback(onToggleFavorite)
  const stableOnAttachLayer = useStableCallback(onAttachLayer)
  const closedIds = useViewStateStore((s) => s.closedTreeIds)
  const toggleOpen = useViewStateStore((s) => s.toggleTreeItem)
  const rainbowTree = useSettingsStore((s) => s.prefs.rainbowTree)
  const [editingId, setEditingId] = React.useState<string | null>(null)
  const [renameHint, setRenameHint] = React.useState<{
    id: string
    name: string
    text: string
  } | null>(null)
  const [keyboardFocusId, setKeyboardFocusId] = React.useState<string | null>(selectedId)
  // Only explicit keyboard navigation (`focusRow`) should scroll and move DOM focus to a row.
  // Collapsing or expanding a folder with the mouse replaces `flatRows` while `keyboardFocusId`
  // still points to a previously focused item off-screen; scrolling on every `flatRows` change
  // would yank the tree viewport back down to that item.
  const pendingKeyboardFocusIdRef = React.useRef<string | null>(null)
  const [selectedIds, setSelectedIds] = React.useState<Set<string>>(() =>
    selectedId ? new Set([selectedId]) : new Set(),
  )
  const selectedIdsRef = React.useRef(selectedIds)
  selectedIdsRef.current = selectedIds
  const getSelectedIds = React.useCallback(() => [...selectedIdsRef.current], [])
  const selectionAnchorRef = React.useRef<string | null>(selectedId)
  const handledRenameTriggerRef = React.useRef<string | null>(null)

  // Opening a different note from another part of the app starts a new
  // selection, while modifier-clicks inside the tree stay local to this view.
  React.useEffect(() => {
    setSelectedIds((current) => {
      if (!selectedId) return current.size === 0 ? current : new Set()
      if (current.size === 1 && current.has(selectedId)) return current
      return new Set([selectedId])
    })
    selectionAnchorRef.current = selectedId
  }, [selectedId])

  // ── Flat visible row list ───────────────────────────────────────────────────
  const flatRows = React.useMemo(() => flattenVisible(items, closedIds), [items, closedIds])
  const isHeld = useHeldTreeItems(items)
  /**
   * For what has no menu to leave it out of (keys, a drag): when the core would only refuse, say why
   * under the tree instead of starting it.
   */
  const refuseHeld = React.useCallback(
    (action: "rename" | "delete" | "move", ids: string[], targetId?: string | null) => {
      const held = (id: string) => {
        const item = findTreeItem(items, id)
        return item !== null && isHeld(item)
      }
      if (![...ids, ...(targetId ? [targetId] : [])].some(held)) return false
      const single = ids.length === 1 ? (findTreeItem(items, ids[0])?.name ?? "") : null
      useTreeMessageStore.getState().show({
        id: "held",
        level: "warning",
        ...(action === "delete"
          ? {
              titleKey: "workspace.deleteManyFailed",
              params: { failed: ids.length, total: ids.length },
              lineKey: "notices.tree.deleteHeld",
            }
          : {
              titleKey:
                action === "rename"
                  ? "notices.tree.renameFailed"
                  : single === null
                    ? "notices.tree.moveFailedMany"
                    : "notices.tree.moveFailed",
              params: single === null ? { count: ids.length } : { name: single },
              lineKey: "notices.tree.moveHeld",
            }),
      })
      return true
    },
    [isHeld, items],
  )
  const rootBranchCount = React.useMemo(
    () => items.filter((item) => item.type === "folder" || treeItemHasChildren(item)).length,
    [items],
  )
  const flatRowsRef = React.useRef(flatRows)
  flatRowsRef.current = flatRows

  // Stable on purpose: rows are memoized, and a new callback on every tree change would
  // re-render all of them. A toggle is one store update and nothing else: the rows appear in
  // place, without an animation that would blur them on Windows and re-render every row twice.
  const handleToggleOpen = toggleOpen

  // ── Virtualizer ─────────────────────────────────────────────────────────────
  // Standalone, the tree scrolls in its own box. Given `scrollElement` (even a still-null one), it is
  // one part of a longer column that scrolls as a whole: its rows are then positioned against that
  // scroller, and `scrollMargin` says how far down the scroller the tree starts.
  const shared = scrollElement !== undefined
  const ownScrollRef = React.useRef<HTMLDivElement>(null)
  // What holds the rows: the focus, keyboard and drag code look for rows inside it.
  const contentRef = React.useRef<HTMLDivElement>(null)
  const scrollRef = shared ? contentRef : ownScrollRef
  const treeTopRef = React.useRef<HTMLDivElement>(null)
  const scrollMargin = useScrollMargin(shared ? scrollElement : null, treeTopRef)

  const virtualizer = useVirtualizer({
    count: flatRows.length,
    getScrollElement: () => (shared ? scrollElement : ownScrollRef.current),
    scrollMargin,
    measureElement: measureRow,
    observeElementRect: observeVisibleRect,
    estimateSize: () => 29,
    // Keyed by item, not by index: folding a folder shifts the rows below it, and with index keys
    // every shifted row would be handed another item and re-render.
    getItemKey: React.useCallback((index: number) => flatRows[index]?.item.id ?? index, [flatRows]),
    overscan: 6,
  })
  // Brings a row into view. In a shared column the column is scrolled directly, and only by as
  // much as it really can: the virtualizer's own scroll to an index records the offset it asked
  // for, so a column that could not move there (hidden while the panel warms up, or short enough
  // to show everything) would leave it believing it had scrolled, and the rows above that offset
  // would never be drawn.
  const revealIndex = React.useCallback(
    (index: number) => {
      if (!shared) {
        virtualizer.scrollToIndex(index, { align: "auto" })
        return
      }
      const scroller = scrollElement
      if (!scroller || scroller.clientHeight === 0) return
      const target = virtualizer.getOffsetForIndex(index, "auto")
      if (!target) return
      const max = Math.max(0, scroller.scrollHeight - scroller.clientHeight)
      const top = Math.min(Math.max(0, Math.round(target[0])), max)
      if (Math.abs(top - scroller.scrollTop) >= 1) scroller.scrollTo({ top })
    },
    [scrollElement, shared, virtualizer],
  )
  // A column hidden and shown again (the panel warms up hidden, a view hides it) comes back with
  // its real scroll position without a scroll event: tell the virtualizer where it really is.
  React.useEffect(() => {
    if (!shared || !scrollElement) return
    const observer = new ResizeObserver(() => {
      if (scrollElement.clientHeight === 0) return
      if (Math.abs((virtualizer.scrollOffset ?? 0) - scrollElement.scrollTop) < 1) return
      scrollElement.dispatchEvent(new Event("scroll"))
    })
    observer.observe(scrollElement)
    return () => observer.disconnect()
  }, [scrollElement, shared, virtualizer])

  // A newly created item may be outside the virtualized viewport. Select it,
  // scroll it into view, and only then enter rename mode so its input can take
  // focus reliably regardless of where the note was created.
  React.useEffect(() => {
    if (!triggerRenameId) {
      handledRenameTriggerRef.current = null
      return
    }
    if (handledRenameTriggerRef.current === triggerRenameId) return
    const normalizePath = (path: string) => path.replace(/\\/gu, "/").replace(/\/+$/u, "")
    const normalizedTrigger = normalizePath(triggerRenameId)
    const target = flatRowsRef.current.find(
      (row) =>
        row.item.id === triggerRenameId || normalizePath(row.item.path) === normalizedTrigger,
    )
    if (!target) return
    handledRenameTriggerRef.current = triggerRenameId
    const index = flatRowsRef.current.findIndex((row) => row.item.id === target.item.id)
    if (index !== -1) revealIndex(index)
    setSelectedIds(new Set([target.item.id]))
    selectionAnchorRef.current = target.item.id
    setKeyboardFocusId(target.item.id)
    setEditingId(target.item.id)
  }, [flatRows, triggerRenameId, revealIndex, virtualizer])

  const handleSelect = React.useCallback(
    (id: string, event?: React.MouseEvent<HTMLElement>) => {
      const currentRows = flatRowsRef.current
      const additive = Boolean(event?.metaKey || event?.ctrlKey)
      const anchor = selectionAnchorRef.current
      const anchorIndex = anchor ? currentRows.findIndex((row) => row.item.id === anchor) : -1
      const currentIndex = currentRows.findIndex((row) => row.item.id === id)

      if (event?.shiftKey && anchorIndex !== -1 && currentIndex !== -1) {
        const from = Math.min(anchorIndex, currentIndex)
        const to = Math.max(anchorIndex, currentIndex)
        setSelectedIds(new Set(currentRows.slice(from, to + 1).map((row) => row.item.id)))
        return
      }

      if (additive) {
        setSelectedIds((current) => {
          const next = new Set(current)
          if (next.has(id)) next.delete(id)
          else next.add(id)
          return next
        })
        selectionAnchorRef.current = id
        return
      }

      setSelectedIds((current) => (current.size === 1 && current.has(id) ? current : new Set([id])))
      selectionAnchorRef.current = id
      // Plain folders never open their cards in this mode, including empty/JSON-only folders.
      // Notes with their own folder still open as notes; click, Enter and Space agree.
      const picked = currentRows[currentIndex]?.item
      if (useSettingsStore.getState().prefs.files.folderClickToggles && picked?.type === "folder") {
        if (treeItemHasChildren(picked)) handleToggleOpen(id)
        return
      }
      stableOnSelect(id)
    },
    [handleToggleOpen, stableOnSelect],
  )

  const handleKeyboardSelect = React.useCallback((id: string) => handleSelect(id), [handleSelect])

  const focusRow = React.useCallback(
    (id: string) => {
      pendingKeyboardFocusIdRef.current = id
      setKeyboardFocusId(id)
      const index = flatRows.findIndex((row) => row.item.id === id)
      if (index !== -1) revealIndex(index)
    },
    [flatRows, revealIndex],
  )

  React.useEffect(() => {
    // While renaming, the input owns focus. Cancelling the pending row-focus
    // frame is essential for nested creation: focusing the parent row after
    // the input mounts would blur it and immediately commit the default name.
    if (!keyboardFocusId || editingId) return
    if (pendingKeyboardFocusIdRef.current !== keyboardFocusId) return
    const ownsFocus = () => {
      const active = document.activeElement
      return !active || active === document.body || scrollRef.current?.contains(active)
    }
    // Saved metadata replaces flatRows too. Only restore a row's focus while
    // the tree owns it; an editor or another panel may now be receiving input.
    if (!ownsFocus()) {
      pendingKeyboardFocusIdRef.current = null
      return
    }
    const index = flatRows.findIndex((row) => row.item.id === keyboardFocusId)
    if (index === -1) {
      pendingKeyboardFocusIdRef.current = null
      return
    }
    pendingKeyboardFocusIdRef.current = null
    revealIndex(index)
    const frame = requestAnimationFrame(() => {
      if (!ownsFocus()) return
      const row = Array.from(
        scrollRef.current?.querySelectorAll<HTMLElement>("[data-tree-item-id]") ?? [],
      ).find((element) => element.dataset.treeItemId === keyboardFocusId)
      row?.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(frame)
  }, [editingId, flatRows, keyboardFocusId, revealIndex, scrollRef, virtualizer])

  const { handleTreeKeyDown } = useTreeKeyboard({
    items,
    flatRows,
    closedIds,
    toggleOpen: handleToggleOpen,
    selectedId,
    selectedIds,
    keyboardFocusId,
    focusRow,
    setEditingId: (id) => {
      if (id === null || !refuseHeld("rename", [id])) setEditingId(id)
    },
    onSelect: handleKeyboardSelect,
    onDelete:
      stableOnDelete &&
      ((id) => {
        if (!refuseHeld("delete", [id])) stableOnDelete(id)
      }),
    onDeleteMany:
      stableOnDeleteMany &&
      ((ids) => {
        if (!refuseHeld("delete", ids)) stableOnDeleteMany(ids)
      }),
    scrollRef,
  })

  // Scroll the selected item into view when the selection changes. With auto-reveal the
  // folders around it are opened first (also when auto-reveal is switched on), and the
  // scroll waits for the rows they add; folders closed by hand later stay closed.
  const expandTreeItems = useViewStateStore((s) => s.expandTreeItems)
  // `waitForRows`: folders were just asked to open, so the item may appear one render later.
  const pendingRevealRef = React.useRef<{ id: string; waitForRows: boolean } | null>(null)
  const prevSelectedIdRef = React.useRef<string | null>(null)
  const prevAutoRevealRef = React.useRef(autoReveal)
  React.useEffect(() => {
    const switchedOn = autoReveal && !prevAutoRevealRef.current
    prevAutoRevealRef.current = autoReveal
    if (selectedId === prevSelectedIdRef.current && !switchedOn) return
    prevSelectedIdRef.current = selectedId
    if (!selectedId) return
    const closedAround = autoReveal
      ? (ancestorIds(items, selectedId) ?? []).filter((id) => closedIds.has(id))
      : []
    if (closedAround.length > 0) expandTreeItems(closedAround)
    pendingRevealRef.current = { id: selectedId, waitForRows: closedAround.length > 0 }
    // Runs only when the selection or the auto-reveal switch changes; `items` and `closedIds` are read fresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, autoReveal])
  React.useEffect(() => {
    const pending = pendingRevealRef.current
    if (!pending) return
    const idx = flatRows.findIndex((r) => r.item.id === pending.id)
    if (idx === -1 && pending.waitForRows) {
      pending.waitForRows = false
      return
    }
    // Shown or not (a filter may hide it), the reveal is over: no later jump to it.
    pendingRevealRef.current = null
    if (idx !== -1) revealIndex(idx)
  }, [flatRows, selectedId, autoReveal, revealIndex, virtualizer])

  const { ptrDrag, onPtrDragStart } = useTreeDnd({
    onMoveItem:
      onMoveItem &&
      ((sourceIds, targetId) => {
        if (!refuseHeld("move", sourceIds, targetId)) onMoveItem(sourceIds, targetId)
      }),
    onReorderItems,
    selectedIds,
  })
  const ptrDragSourceIds = React.useMemo(
    () => new Set(ptrDrag?.sourceIds ?? []),
    [ptrDrag?.sourceIds],
  )

  const totalSize = virtualizer.getTotalSize()
  const handleStartEdit = React.useCallback((id: string) => setEditingId(id), [])
  const handleContextMenuSelect = React.useCallback(
    (id: string) => {
      setSelectedIds((current) => (current.size === 1 && current.has(id) ? current : new Set([id])))
      selectionAnchorRef.current = id
      stableOnContextMenuSelect?.(id)
    },
    [stableOnContextMenuSelect],
  )
  const handleFinishEdit = React.useCallback(
    (id: string, newName: string | null) => {
      setEditingId(null)
      setRenameHint(null)
      if (!newName) return
      // A refused name opens the field again with the typed name and the reason under it
      // (docs/notices.md, section 8); any other end leaves the row as it is.
      void Promise.resolve(stableOnRename?.(id, newName))
        .then((outcome) => {
          const text = renameFailureText(outcome)
          if (!text) return
          setRenameHint({ id, name: newName, text })
          setEditingId(id)
        })
        // The rename reports its own failure as an outcome; a throw here has nothing to show.
        .catch(() => undefined)
    },
    [stableOnRename],
  )

  // A collapsed, filtered or virtualized row cannot be the tree's only Tab stop.
  const renderedRows = virtualizer.getVirtualItems()
  const tabStopId = renderedRows.some(({ index }) => flatRows[index].item.id === keyboardFocusId)
    ? keyboardFocusId
    : flatRows[virtualizer.range?.startIndex ?? renderedRows[0]?.index]?.item.id

  const treeProps = {
    "data-drag-target": ROOT_DROP_TARGET,
    role: "tree",
    "aria-multiselectable": true,
    "aria-label": t("panels.files"),
    tabIndex: tabStopId ? -1 : 0,
    onKeyDown: (event: React.KeyboardEvent<HTMLDivElement>) => {
      // Portalled menus and rename inputs own their keyboard events.
      if (event.defaultPrevented || !event.currentTarget.contains(event.target as Node)) return
      const target = event.target as HTMLElement
      if (target !== event.currentTarget && !target.matches('[role="treeitem"]')) return
      if (event.key === "Escape" && selectedIds.size > 1 && target.dataset.treeItemId) {
        event.preventDefault()
        selectionAnchorRef.current = target.dataset.treeItemId
        setSelectedIds(new Set([target.dataset.treeItemId]))
        return
      }
      handleTreeKeyDown(event)
    },
    style: { cursor: ptrDrag ? "grabbing" : undefined },
  } as const

  return (
    <div
      ref={shared ? contentRef : undefined}
      className={shared ? "relative" : "relative h-full min-h-0"}
    >
      {/* Standalone, this is the scroll container the virtualizer needs; in a shared column it is
          only the tree's box and the column around it scrolls. */}
      <div
        ref={shared ? undefined : ownScrollRef}
        {...treeProps}
        className={
          shared
            ? "select-none focus:outline-hidden"
            : "amby-tree-scroll h-full overflow-y-auto select-none focus:outline-hidden"
        }
      >
        {/* Virtualized content — absolute-positioned rows inside a sized container */}
        <div ref={treeTopRef} style={{ height: totalSize, position: "relative", padding: "6px" }}>
          {renderedRows.map((virtualRow) => {
            const row = flatRows[virtualRow.index]
            const isRowSelected = selectedIds.has(row.item.id)
            const multiSelectCount = isRowSelected && selectedIds.size > 1 ? selectedIds.size : 0
            // "Delete selected" acts on all of them, so one held item takes it away.
            const isRowHeld = multiSelectCount
              ? flatRows.some((other) => selectedIds.has(other.item.id) && isHeld(other.item))
              : isHeld(row.item)
            const treeBranchColor =
              rainbowTree && row.branchIndex !== null
                ? treeBranchGradientColor(row.branchIndex, rootBranchCount)
                : undefined
            return (
              <div
                key={virtualRow.key}
                className="amby-tree-virtual-row"
                data-index={virtualRow.index}
                data-tree-level={row.level}
                data-tree-branch={row.branchIndex === null ? undefined : row.branchIndex}
                ref={virtualizer.measureElement}
                style={
                  {
                    position: "absolute",
                    top: 0,
                    left: 0,
                    right: 0,
                    transform: `translateY(${Math.round(virtualRow.start - scrollMargin)}px)`,
                    padding: "0 0 1px",
                    "--tree-level": row.level,
                    ...(treeBranchColor ? { "--tree-branch-color": treeBranchColor } : {}),
                    ...(editingId === row.item.id ? { zIndex: 30 } : {}),
                  } as React.CSSProperties
                }
              >
                <div>
                  <TreeNode
                    item={row.item}
                    held={isRowHeld}
                    level={row.level}
                    isOpen={!closedIds.has(row.item.id)}
                    onToggleOpen={handleToggleOpen}
                    isEditing={editingId === row.item.id}
                    renameHint={renameHint?.id === row.item.id ? renameHint : null}
                    onStartEdit={handleStartEdit}
                    onFinishEdit={handleFinishEdit}
                    isSelected={isRowSelected}
                    multiSelectCount={multiSelectCount}
                    getSelectedIds={getSelectedIds}
                    isKeyboardFocused={tabStopId === row.item.id}
                    onKeyboardFocus={setKeyboardFocusId}
                    onSelect={handleSelect}
                    onDelete={stableOnDelete}
                    onDeleteMany={stableOnDeleteMany}
                    onNewFile={stableOnNewFile}
                    onNewFolder={stableOnNewFolder}
                    onNewSketch={stableOnNewSketch}
                    onNewDatabase={stableOnNewDatabase}
                    onAttachCanvas={stableOnAttachCanvas}
                    onAttachSketch={stableOnAttachSketch}
                    onOpenInNewTab={stableOnOpenInNewTab}
                    onOpenSplitRight={stableOnOpenSplitRight}
                    onOpenInNewWindow={stableOnOpenInNewWindow}
                    onCloneFile={stableOnCloneFile}
                    onConvertFolderToNote={stableOnConvertFolderToNote}
                    onOpenInExplorer={stableOnOpenInExplorer}
                    onSetIcon={stableOnSetIcon}
                    onContextMenuSelect={handleContextMenuSelect}
                    onPtrDragStart={onPtrDragStart}
                    isPtrDragSource={ptrDragSourceIds.has(row.item.id)}
                    isPtrDragTarget={
                      ptrDrag?.targetId === row.item.id && ptrDrag.dropPosition === null
                    }
                    favorites={favorites}
                    onToggleFavorite={stableOnToggleFavorite}
                    onAttachLayer={stableOnAttachLayer}
                    supernotesEnabled={supernotesEnabled}
                    canCreateDatabaseLayer={canCreateDatabaseLayer}
                    linkedLayersByDoc={linkedLayersByDoc}
                    canvasEnabled={canvasEnabled}
                    sketchEnabled={sketchEnabled}
                  />
                </div>
                {ptrDrag?.targetId === row.item.id &&
                  ptrDrag.dropPosition !== null &&
                  ptrDrag.dropPosition !== "end" && (
                    <motion.div
                      layoutId="amby-tree-drop-indicator"
                      className="amby-tree-drop-indicator"
                      data-position={ptrDrag.dropPosition}
                      initial={{ opacity: 0, scaleX: 0.72 }}
                      animate={{ opacity: 1, scaleX: 1 }}
                      transition={motionTransitions.reorder}
                      aria-hidden="true"
                    />
                  )}
              </div>
            )
          })}
        </div>

        {/* Root-level drop zone shown at the bottom of the list */}
        <div
          data-tree-root-drop-zone="true"
          className={cn(
            "relative mx-1.5 mt-1 min-h-10 rounded border border-transparent",
            ptrDrag?.dropPosition === "end" && "border-accent/40 bg-accent/5",
          )}
        >
          {ptrDrag?.dropPosition === "end" && (
            <motion.div
              layoutId="amby-tree-drop-indicator"
              className="amby-tree-drop-indicator amby-tree-drop-indicator--root"
              data-position="after"
              initial={{ opacity: 0, scaleX: 0.72 }}
              animate={{ opacity: 1, scaleX: 1 }}
              transition={motionTransitions.reorder}
              aria-hidden="true"
            />
          )}
        </div>
      </div>
      {/* A shared column's panel draws the scrollbar and the message over its own frame. */}
      {!shared && <TreeScrollbar scrollRef={scrollRef} />}
      {!shared && <TreeMessage />}

      {typeof document !== "undefined" &&
        createPortal(
          <AnimatePresence>
            {ptrDrag?.active && (
              <motion.div
                initial={{ opacity: 0, scale: 0.86 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.86 }}
                transition={motionTransitions.reorder}
                style={{
                  position: "fixed",
                  left: 14,
                  top: 10,
                  x: ptrDrag.ghostX,
                  y: ptrDrag.ghostY,
                  pointerEvents: "none",
                }}
                className="z-drag flex items-center gap-1.5 rounded-md bg-surface-hover px-2 py-1 text-xs/[inherit] text-fg shadow-4 ring-1 ring-accent/45"
              >
                <FileText className="size-3.5 shrink-0" />
                <span className="max-w-40 truncate">{ptrDrag.sourceName}</span>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body,
        )}
    </div>
  )
}

/**
 * Memoized: a panel around the tree re-renders when one of its sections folds, and the tree's rows
 * need not follow. The tree keeps its callbacks stable itself, so the panel's must only not change
 * on such a render.
 */
export const SidebarTree = React.memo(SidebarTreeView)
