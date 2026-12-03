"use client"

import * as React from "react"
import { useTranslation } from "react-i18next"
import { FileText } from "lucide-react"
import { AnimatePresence, motion } from "motion/react"
import { useVirtualizer } from "@tanstack/react-virtual"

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
import { useTreeKeyboard } from "./use-tree-keyboard"
import { useTreeDnd } from "./use-tree-dnd"
import { useStableCallback } from "./use-stable-callback"
import { renameFailureText } from "../file-actions/rename-outcome"
import { TreeMessage } from "./tree-message"
import { TreeScrollbar } from "./tree-scrollbar"

/** Enough to fill a tall viewport; rows below it are not seen while the animation runs. */
const MAX_ANIMATED_ROWS = 24

export function SidebarTree({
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
  onOpenSplitDown,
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
  const stableOnOpenSplitDown = useStableCallback(onOpenSplitDown)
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
  // Rows to animate after a folder toggle: the ones that appeared, or the ones that moved up.
  const [folderMotion, setFolderMotion] = React.useState<{
    kind: "expand" | "collapse"
    ids: Map<string, number>
  } | null>(null)
  const itemsRef = React.useRef(items)
  itemsRef.current = items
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
  const selectionAnchorRef = React.useRef<string | null>(selectedId)
  const handledRenameTriggerRef = React.useRef<string | null>(null)

  // Opening a different note from another part of the app starts a new
  // selection, while modifier-clicks inside the tree stay local to this view.
  React.useEffect(() => {
    setSelectedIds(selectedId ? new Set([selectedId]) : new Set())
    selectionAnchorRef.current = selectedId
  }, [selectedId])

  // ── Flat visible row list ───────────────────────────────────────────────────
  const flatRows = React.useMemo(() => flattenVisible(items, closedIds), [items, closedIds])
  const rootBranchCount = React.useMemo(
    () => items.filter((item) => item.type === "folder" || treeItemHasChildren(item)).length,
    [items],
  )
  const flatRowsRef = React.useRef(flatRows)
  flatRowsRef.current = flatRows

  React.useEffect(() => {
    if (!folderMotion) return
    // A row scrolled into view later must not play the animation again.
    const timer = window.setTimeout(() => setFolderMotion(null), 240)
    return () => window.clearTimeout(timer)
  }, [folderMotion])

  // Stable on purpose: rows are memoized, and a new callback on every tree change would
  // re-render all of them.
  const handleToggleOpen = React.useCallback(
    (id: string) => {
      const closed = useViewStateStore.getState().closedTreeIds
      const opening = closed.has(id)
      const nextClosed = new Set(closed)
      if (opening) nextClosed.delete(id)
      else nextClosed.add(id)
      toggleOpen(id)

      const rows = flattenVisible(itemsRef.current, nextClosed)
      const folderIndex = rows.findIndex((row) => row.item.id === id)
      if (folderIndex === -1) return
      const ids = new Map<string, number>()
      for (let i = folderIndex + 1; i < rows.length && ids.size < MAX_ANIMATED_ROWS; i += 1) {
        if (opening && rows[i].level <= rows[folderIndex].level) break
        ids.set(rows[i].item.id, ids.size)
      }
      setFolderMotion({ kind: opening ? "expand" : "collapse", ids })
    },
    [toggleOpen],
  )

  // ── Virtualizer ─────────────────────────────────────────────────────────────
  const scrollRef = React.useRef<HTMLDivElement>(null)

  const virtualizer = useVirtualizer({
    count: flatRows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 29,
    overscan: 6,
  })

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
    if (index !== -1) virtualizer.scrollToIndex(index, { align: "auto" })
    setSelectedIds(new Set([target.item.id]))
    selectionAnchorRef.current = target.item.id
    setKeyboardFocusId(target.item.id)
    setEditingId(target.item.id)
  }, [flatRows, triggerRenameId, virtualizer])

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

      setSelectedIds(new Set([id]))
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
      if (index !== -1) virtualizer.scrollToIndex(index, { align: "auto" })
    },
    [flatRows, virtualizer],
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
    virtualizer.scrollToIndex(index, { align: "auto" })
    const frame = requestAnimationFrame(() => {
      if (!ownsFocus()) return
      const row = Array.from(
        scrollRef.current?.querySelectorAll<HTMLElement>("[data-tree-item-id]") ?? [],
      ).find((element) => element.dataset.treeItemId === keyboardFocusId)
      row?.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(frame)
  }, [editingId, flatRows, keyboardFocusId, virtualizer])

  const { handleTreeKeyDown } = useTreeKeyboard({
    items,
    flatRows,
    closedIds,
    toggleOpen: handleToggleOpen,
    selectedId,
    selectedIds,
    keyboardFocusId,
    focusRow,
    setEditingId,
    onSelect: handleKeyboardSelect,
    onDelete: stableOnDelete,
    onDeleteMany: stableOnDeleteMany,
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
    if (idx !== -1) virtualizer.scrollToIndex(idx, { align: "auto" })
  }, [flatRows, selectedId, autoReveal, virtualizer])

  const { ptrDrag, onPtrDragStart } = useTreeDnd({
    onMoveItem,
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
      setSelectedIds(new Set([id]))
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

  return (
    <div className="relative h-full min-h-0">
      {/* Scroll container — owns the ref the virtualizer needs */}
      <div
        ref={scrollRef}
        data-drag-target={ROOT_DROP_TARGET}
        role="tree"
        aria-multiselectable="true"
        aria-label={t("panels.files")}
        tabIndex={keyboardFocusId ? -1 : 0}
        onKeyDown={handleTreeKeyDown}
        className="amby-tree-scroll h-full overflow-y-auto select-none focus:outline-none"
        style={{ cursor: ptrDrag ? "grabbing" : undefined }}
      >
        {/* Virtualized content — absolute-positioned rows inside a sized container */}
        <div style={{ height: totalSize, position: "relative", padding: "6px" }}>
          {virtualizer.getVirtualItems().map((virtualRow) => {
            const row = flatRows[virtualRow.index]
            const treeBranchColor =
              rainbowTree && row.branchIndex !== null
                ? treeBranchGradientColor(row.branchIndex, rootBranchCount)
                : undefined
            const motionOrder = folderMotion?.ids.get(row.item.id)
            const expanding = motionOrder !== undefined && folderMotion?.kind === "expand"
            const collapsing = motionOrder !== undefined && folderMotion?.kind === "collapse"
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
                    transform: `translateY(${Math.round(virtualRow.start)}px)`,
                    padding: "0 0 1px",
                    "--tree-level": row.level,
                    ...(treeBranchColor ? { "--tree-branch-color": treeBranchColor } : {}),
                    ...(editingId === row.item.id ? { zIndex: 30 } : {}),
                  } as React.CSSProperties
                }
              >
                <motion.div
                  initial={expanding ? { opacity: 0, y: -6 } : false}
                  // Keyframes, because the virtualizer reuses this element for another row.
                  animate={{
                    opacity: expanding ? [0, 1] : 1,
                    y: expanding ? [-6, 0] : collapsing ? [8, 0] : 0,
                  }}
                  transition={{
                    ...motionTransitions.enter,
                    delay: expanding ? Math.min(motionOrder * 0.01, 0.06) : 0,
                  }}
                >
                  <TreeNode
                    item={row.item}
                    level={row.level}
                    isOpen={!closedIds.has(row.item.id)}
                    onToggleOpen={handleToggleOpen}
                    isEditing={editingId === row.item.id}
                    renameHint={renameHint?.id === row.item.id ? renameHint : null}
                    onStartEdit={handleStartEdit}
                    onFinishEdit={handleFinishEdit}
                    selectedIds={selectedIds}
                    isKeyboardFocused={keyboardFocusId === row.item.id}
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
                    onOpenSplitDown={stableOnOpenSplitDown}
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
                </motion.div>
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
            ptrDrag?.dropPosition === "end" && "border-primary/40 bg-primary/5",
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
      <TreeScrollbar scrollRef={scrollRef} />
      <TreeMessage />

      <AnimatePresence>
        {ptrDrag?.active && (
          <motion.div
            initial={{ opacity: 0, scale: 0.86, y: 6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.86, y: 6 }}
            transition={motionTransitions.reorder}
            style={{
              position: "fixed",
              left: ptrDrag.ghostX + 14,
              top: ptrDrag.ghostY + 10,
              pointerEvents: "none",
              zIndex: 9999,
            }}
            className="flex items-center gap-1.5 rounded-md bg-accent px-2 py-1 text-[12px] text-foreground shadow-xl ring-1 ring-primary/45"
          >
            <FileText className="size-3.5 shrink-0" />
            <span className="max-w-40 truncate">{ptrDrag.sourceName}</span>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
