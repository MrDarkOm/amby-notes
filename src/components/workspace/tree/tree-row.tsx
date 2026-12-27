"use client"

import { IconButton } from "@/components/ui/icon-button"
import { Button } from "@/components/ui/button"
import { pressHold } from "@/lib/press-hold"
import { treeRowInset } from "./tree-metrics"
import { fileManagerPlace } from "../show-in-file-manager"
import * as React from "react"
import { useTranslation } from "react-i18next"
import {
  AppWindow,
  Archive,
  ChevronRight,
  Columns2,
  Copy,
  Database,
  FilePlus,
  FileText,
  Files,
  FolderOpen,
  FolderPlus,
  LayoutGrid,
  Paperclip,
  PenLine,
  Pencil,
  Smile,
  SquareArrowOutUpRight,
  Star,
  Trash2,
} from "lucide-react"

import { cn } from "@/lib/utils"
import { countFolderContents } from "../folder-view-utils"
import { EmojiPickerPanel } from "../tiptap/EmojiPickerPanel"
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuTrigger,
  ContextMenuSub,
  ContextMenuSubTrigger,
  ContextMenuSubContent,
} from "@/components/ui/context-menu"
import { Dialog, DialogContent } from "@/components/ui/dialog"
import { RenameHint } from "../notices/rename-hint"
import { TreeItemIcon, TreeItemStatusIcon } from "./tree-icons"
import { treeItemHasChildren, type AttachableLayer, type TreeNodeProps } from "./tree-types"
import { isEnterKey } from "@/lib/keyboard"
import { useNoteModulesStore } from "../note-modules/note-modules-store"
import { toRelativeVaultPath, treeItemLayers } from "../workspace-tree-utils"
import { useVaultStore } from "../use-vault-store"
import { useTreeContextMenuItems } from "@/lib/modules/host"
import { PluginNoteMenuItems } from "../plugins/plugin-note-menu-items"

type TreeRowProps = TreeNodeProps & {
  isSelected: boolean
  multiSelectCount: number
  getSelectedIds?: () => string[]
  /** An unfinished recovery holds it: the core refuses to rename, move, archive or delete it. */
  held?: boolean
}

export const TreeNode = React.memo(
  function TreeNode({
    item,
    held = false,
    level,
    isOpen,
    onToggleOpen,
    isEditing,
    renameHint,
    onStartEdit,
    onFinishEdit,
    isSelected,
    multiSelectCount,
    getSelectedIds,
    isKeyboardFocused,
    onKeyboardFocus,
    onSelect,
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
    onSetIcon,
    onContextMenuSelect,
    onPtrDragStart,
    isPtrDragSource,
    isPtrDragTarget,
    favorites,
    onToggleFavorite,
    onAttachLayer,
    supernotesEnabled = true,
    canCreateDatabaseLayer = false,
    linkedLayersByDoc,
    canvasEnabled = true,
    sketchEnabled = true,
  }: TreeRowProps) {
    const { t } = useTranslation()
    const vault = useVaultStore((state) => state.vault)
    const contributedMenuItems = useTreeContextMenuItems(item, vault)
    const templatesEnabled = useNoteModulesStore((state) => state.templatesEnabled)
    const showTemplateDialog = useNoteModulesStore((state) => state.show)
    const [pendingAttach, setPendingAttach] = React.useState<AttachableLayer | null>(null)
    const [editValue, setEditValue] = React.useState(item.name)
    const inputRef = React.useRef<HTMLInputElement>(null)

    const hasChildren = treeItemHasChildren(item)
    const isMultiSelection = isSelected && multiSelectCount > 1
    const isDragSource = isPtrDragSource
    const isDirectoryTarget =
      item.type === "folder" || (item.type === "database" && !item.bundleMember)
    const canReceiveDrop =
      isDirectoryTarget ||
      (supernotesEnabled &&
        (item.type === "file" || item.type === "canvas" || item.type === "sketch"))
    const canNest = !item.bundleMember && (supernotesEnabled || isDirectoryTarget)
    const canReceiveMove = item.type === "folder" || (canReceiveDrop && hasChildren)
    const isDragTarget = isPtrDragTarget && canReceiveDrop
    // Keep the tree content close to the panel edge while preserving one
    // icon-sized branch step per nested level. Expandable rows do not need a
    // separate chevron reservation because the chevron overlays the icon.
    const paddingLeft = treeRowInset(level)

    // Sync edit value and focus when entering edit mode. Deferring focus until
    // the browser has completed the row update avoids a transient blur from
    // virtualization/context-menu event handlers.
    React.useEffect(() => {
      if (isEditing) {
        // A refused name comes back into the field as it was typed, so it can be fixed.
        setEditValue(renameHint?.name ?? item.name)
        const timer = window.setTimeout(() => {
          inputRef.current?.focus()
          inputRef.current?.select()
        }, 0)
        return () => window.clearTimeout(timer)
      }
    }, [isEditing, item.name, renameHint?.name])

    // The reason stays under the field only while the field holds the name that was refused.
    const hintText =
      isEditing && renameHint && editValue.trim() === renameHint.name ? renameHint.text : null

    function commitRename() {
      const trimmed = editValue.trim()
      onFinishEdit(item.id, trimmed && trimmed !== item.name ? trimmed : null)
    }

    function handleKeyDown(e: React.KeyboardEvent) {
      if (isEnterKey(e)) commitRename()
      if (e.key === "Escape") onFinishEdit(item.id, null)
      e.stopPropagation()
    }

    function handlePointerDown(e: React.PointerEvent) {
      // The row and the empty tree both have a Radix hold timer. Only arm the row on touch.
      if (e.pointerType === "touch" && e.currentTarget.closest("[data-mobile-panel]")) return
      if (e.button === 0 && !isEditing) {
        const star = (e.target as Element).closest('[data-tree-file-status][role="button"]')
        if (star) {
          pressHold(star, "icon")
        } else if (!e.ctrlKey && !e.metaKey && !e.shiftKey) {
          const row = (e.currentTarget as Element).closest(".amby-tree-row") ?? e.currentTarget
          pressHold(row, "row")
        }
      }
      if (e.button !== 0 || isEditing || item.bundleMember) return
      onPtrDragStart(item.id, item.name, item.path ?? item.id, e.clientX, e.clientY)
    }

    function handleMiddleMouseDown(e: React.MouseEvent) {
      if (e.button === 1 && !isEditing && onOpenInNewTab) {
        // Prevent Windows/Chromium middle-click autoscroll indicator when opening in a new tab.
        e.preventDefault()
      }
    }

    function handleAuxClick(e: React.MouseEvent) {
      if (e.button !== 1 || isEditing || !onOpenInNewTab) return
      e.preventDefault()
      e.stopPropagation()
      onOpenInNewTab(item.id)
    }

    function handleContextMenu(e: React.MouseEvent) {
      e.stopPropagation()
      if (!isSelected) onContextMenuSelect?.(item.id)
    }

    const folderCounts =
      item.type === "folder" || hasChildren ? countFolderContents(item) : undefined
    const folderContentsTooltip = folderCounts
      ? t("tree.folderContents", {
          files: folderCounts.notes,
          folders: folderCounts.folders,
        })
      : undefined

    const nameNode = isEditing ? (
      <>
        <input
          ref={inputRef}
          value={editValue}
          onChange={(e) => setEditValue(e.target.value)}
          // Leaving the field with the refused name still in it gives up, instead of asking again.
          onBlur={() => (hintText ? onFinishEdit(item.id, null) : commitRename())}
          onKeyDown={handleKeyDown}
          onClick={(e) => e.stopPropagation()}
          aria-invalid={hintText ? true : undefined}
          aria-describedby={hintText ? `rename-hint-${item.id}` : undefined}
          className="w-full min-w-0 bg-transparent p-0 text-ui text-fg outline-hidden selection:bg-accent/25"
        />
        {hintText && (
          <RenameHint
            id={`rename-hint-${item.id}`}
            text={hintText}
            className="absolute inset-x-0 top-full z-30 mt-0.5"
          />
        )}
      </>
    ) : (
      <span
        // The shared tooltip provider handles pointerover at document level.
        // Measure only the hovered name, before that event reaches the provider.
        onPointerOver={(event) => {
          const label = event.currentTarget
          if (label.scrollWidth > label.clientWidth + 1) {
            label.dataset.ambyTooltip = [item.name, folderContentsTooltip]
              .filter(Boolean)
              .join("\n")
            label.dataset.tooltipSide = "right"
          } else {
            delete label.dataset.ambyTooltip
            delete label.dataset.tooltipSide
          }
        }}
        className="min-w-0 flex-1 truncate"
      >
        {item.name}
      </span>
    )

    const isFavorite = favorites?.has(item.id) ?? false
    const statusNode = (
      <TreeItemStatusIcon
        item={item}
        isFavorite={isFavorite}
        onActivate={onToggleFavorite ? () => onToggleFavorite(item.id) : undefined}
        label={isFavorite ? t("tree.removeBookmark") : t("tree.addBookmark")}
      />
    )

    const defaultIcon = item.type === "folder" ? "folder" : "file"
    const layers = treeItemLayers(item, linkedLayersByDoc?.[item.id])
    const canAddLayers = supernotesEnabled && item.type !== "folder" && !item.bundleMember
    const attachLooseVisual =
      !item.bundleMembers && !layers.note && !layers.database
        ? item.path.endsWith(".canvas")
          ? onAttachCanvas
          : item.path.endsWith(".excalidraw")
            ? onAttachSketch
            : undefined
        : undefined
    const noteAvailable = !layers.note && !attachLooseVisual
    const canvasAvailable = canvasEnabled && !layers.canvas
    const databaseAvailable = canCreateDatabaseLayer && !layers.database
    const sketchAvailable = sketchEnabled && !layers.sketch
    const canAttach =
      !held &&
      canAddLayers &&
      (Boolean(attachLooseVisual) ||
        (Boolean(onAttachLayer) &&
          (noteAvailable || canvasAvailable || databaseAvailable || sketchAvailable)))

    const ctxItems = (
      <ContextMenuContent className="w-60 border-line bg-surface-overlay text-fg">
        {isMultiSelection && (
          <ContextMenuLabel className="text-xs text-fg-muted">
            {t("tree.selectedCount", { count: multiSelectCount })}
          </ContextMenuLabel>
        )}
        {/* Zone 1: actions affecting the selected file. */}
        {!isMultiSelection && onOpenInNewTab && (
          <ContextMenuItem
            className="flex items-center gap-2 text-ui focus:bg-surface-hover focus:text-fg"
            onSelect={() => onOpenInNewTab(item.id)}
          >
            <SquareArrowOutUpRight className="size-3.5 text-fg-muted" />
            {t("tree.openInNewTab")}
          </ContextMenuItem>
        )}
        {!isMultiSelection && onOpenSplitRight && (
          <ContextMenuItem
            className="flex items-center gap-2 text-ui focus:bg-surface-hover focus:text-fg"
            onSelect={() => onOpenSplitRight(item.id)}
          >
            <Columns2 className="size-3.5 text-fg-muted" />
            {t("tabs.openToRight")}
          </ContextMenuItem>
        )}
        {!isMultiSelection && item.type !== "folder" && onOpenInNewWindow && (
          <ContextMenuItem
            className="flex items-center gap-2 text-ui focus:bg-surface-hover focus:text-fg"
            onSelect={() => onOpenInNewWindow(item.id)}
          >
            <AppWindow className="size-3.5 text-fg-muted" />
            {t("tree.openInNewWindow")}
          </ContextMenuItem>
        )}
        {!isMultiSelection && (
          <ContextMenuSub>
            <ContextMenuSubTrigger className="flex items-center gap-2 text-ui focus:bg-surface-hover focus:text-fg data-[state=open]:bg-surface-hover">
              <Smile className="size-3.5 text-fg-muted" />
              {t("tree.fileAppearance")}
            </ContextMenuSubTrigger>
            <ContextMenuSubContent className="min-w-0 rounded-[10px] border-0 bg-transparent p-0 shadow-none">
              <EmojiPickerPanel
                onSelect={(emojiData) => onSetIcon?.(item.id, emojiData.native)}
                onClear={() => onSetIcon?.(item.id, defaultIcon)}
                onClose={() => {}}
              />
            </ContextMenuSubContent>
          </ContextMenuSub>
        )}

        {!isMultiSelection && <ContextMenuSeparator className="bg-surface-hover" />}

        {/* Zone 2: nest, attach, bookmark. */}
        {!isMultiSelection && canNest && (
          <ContextMenuSub>
            <ContextMenuSubTrigger className="flex items-center gap-2 text-ui focus:bg-surface-hover focus:text-fg data-[state=open]:bg-surface-hover">
              <FilePlus className="size-3.5 text-fg-muted" />
              {t("tree.nest")}
            </ContextMenuSubTrigger>
            <ContextMenuSubContent className="w-52 border-line bg-surface-overlay text-fg">
              <ContextMenuItem
                className="flex items-center gap-2 text-ui focus:bg-surface-hover focus:text-fg"
                onSelect={() => {
                  // Let Radix finish restoring focus after the context menu closes;
                  // otherwise that restore can blur the rename input immediately.
                  const parentId = item.id
                  window.setTimeout(() => void onNewFile?.(parentId), 80)
                }}
              >
                <FileText className="size-3.5 text-fg-muted" />
                {t("filesPanel.newNote")}
              </ContextMenuItem>
              {templatesEnabled && (
                <ContextMenuItem
                  className="flex items-center gap-2 text-ui focus:bg-surface-hover focus:text-fg"
                  onSelect={() => {
                    const parentPath = item.path
                    window.setTimeout(() => showTemplateDialog(parentPath), 80)
                  }}
                >
                  <Files className="size-3.5 text-fg-muted" />
                  {t("filesPanel.newFromTemplate")}
                </ContextMenuItem>
              )}
              {sketchEnabled && onNewSketch && (
                <ContextMenuItem
                  className="flex items-center gap-2 text-ui focus:bg-surface-hover focus:text-fg"
                  onSelect={() => {
                    const parentId = item.id
                    window.setTimeout(() => void onNewSketch(parentId), 80)
                  }}
                >
                  <PenLine className="size-3.5 text-fg-muted" />
                  {t("filesPanel.newSketch")}
                </ContextMenuItem>
              )}
              {onNewDatabase && (
                <ContextMenuItem
                  className="flex items-center gap-2 text-ui focus:bg-surface-hover focus:text-fg"
                  onSelect={() => onNewDatabase(item.id)}
                >
                  <Database className="size-3.5 text-fg-muted" />
                  {t("filesPanel.database")}
                </ContextMenuItem>
              )}
              {onNewFolder && (
                <ContextMenuItem
                  className="flex items-center gap-2 text-ui focus:bg-surface-hover focus:text-fg"
                  onSelect={() => {
                    const parentId = item.id
                    window.setTimeout(() => void onNewFolder(parentId), 80)
                  }}
                >
                  <FolderPlus className="size-3.5 text-fg-muted" />
                  {t("filesPanel.newFolder")}
                </ContextMenuItem>
              )}
            </ContextMenuSubContent>
          </ContextMenuSub>
        )}
        {!isMultiSelection && canAttach && (
          <ContextMenuSub>
            <ContextMenuSubTrigger className="flex items-center gap-2 text-ui focus:bg-surface-hover focus:text-fg data-[state=open]:bg-surface-hover">
              <Paperclip className="size-3.5 text-fg-muted" />
              {t("tree.attach")}
            </ContextMenuSubTrigger>
            <ContextMenuSubContent className="w-52 border-line bg-surface-overlay text-fg">
              {onAttachLayer && noteAvailable && (
                <ContextMenuItem
                  className="flex items-center gap-2 text-ui focus:bg-surface-hover focus:text-fg"
                  onSelect={() => setPendingAttach("note")}
                >
                  <FileText className="size-3.5 text-fg-muted" />
                  {t("tree.attachNote")}
                </ContextMenuItem>
              )}
              {attachLooseVisual && (
                <ContextMenuItem
                  className="flex items-center gap-2 text-ui focus:bg-surface-hover focus:text-fg"
                  onSelect={() => attachLooseVisual(item.id)}
                >
                  <FileText className="size-3.5 text-fg-muted" />
                  {t("tree.attachToNote")}
                </ContextMenuItem>
              )}
              {onAttachLayer && canvasAvailable && (
                <ContextMenuItem
                  className="flex items-center gap-2 text-ui focus:bg-surface-hover focus:text-fg"
                  onSelect={() => setPendingAttach("canvas")}
                >
                  <LayoutGrid className="size-3.5 text-fg-muted" />
                  {t("tree.attachCanvas")}
                </ContextMenuItem>
              )}
              {onAttachLayer && databaseAvailable && (
                <ContextMenuItem
                  className="flex items-center gap-2 text-ui focus:bg-surface-hover focus:text-fg"
                  onSelect={() => setPendingAttach("database")}
                >
                  <Database className="size-3.5 text-fg-muted" />
                  {t("tree.attachDatabase")}
                </ContextMenuItem>
              )}
              {onAttachLayer && sketchAvailable && (
                <ContextMenuItem
                  className="flex items-center gap-2 text-ui focus:bg-surface-hover focus:text-fg"
                  onSelect={() => setPendingAttach("sketch")}
                >
                  <PenLine className="size-3.5 text-fg-muted" />
                  {t("tree.attachSketch")}
                </ContextMenuItem>
              )}
            </ContextMenuSubContent>
          </ContextMenuSub>
        )}
        {!isMultiSelection && item.type === "folder" && onConvertFolderToNote && (
          <ContextMenuItem
            className="flex items-center gap-2 text-ui focus:bg-surface-hover focus:text-fg"
            onSelect={() => onConvertFolderToNote(item.id)}
          >
            <FileText className="size-3.5 text-fg-muted" />
            {t("tree.convertToNote")}
          </ContextMenuItem>
        )}
        {!isMultiSelection && onToggleFavorite && (
          <ContextMenuItem
            className="flex items-center gap-2 text-ui focus:bg-surface-hover focus:text-fg"
            onSelect={() => onToggleFavorite(item.id)}
          >
            {favorites?.has(item.id) ? (
              <Star className="size-3.5 fill-current text-accent" />
            ) : (
              <Star className="size-3.5 text-fg-muted" />
            )}
            {favorites?.has(item.id) ? t("tree.removeBookmark") : t("tree.addBookmark")}
          </ContextMenuItem>
        )}

        {!isMultiSelection && item.path.toLowerCase().endsWith(".md") && (
          <PluginNoteMenuItems noteId={item.id} path={toRelativeVaultPath(item.path, vault)} />
        )}

        {!isMultiSelection && <ContextMenuSeparator className="bg-surface-hover" />}

        {/* Zone 3: filesystem operations. */}
        {!isMultiSelection && onOpenInExplorer && (
          <ContextMenuItem
            className="flex items-center gap-2 text-ui focus:bg-surface-hover focus:text-fg"
            onSelect={() => onOpenInExplorer(item.path ?? item.id)}
          >
            <FolderOpen className="size-3.5 text-fg-muted" />
            {t("tree.showInExplorer", { place: fileManagerPlace() })}
          </ContextMenuItem>
        )}
        {!isMultiSelection && item.type === "file" && onCloneFile && (
          <ContextMenuItem
            className="flex items-center gap-2 text-ui focus:bg-surface-hover focus:text-fg"
            onSelect={() => onCloneFile(item.id)}
          >
            <Copy className="size-3.5 text-fg-muted" />
            {t("tree.clone")}
          </ContextMenuItem>
        )}
        {!isMultiSelection && !item.bundleMember && !held && (
          <ContextMenuItem
            className="flex items-center gap-2 text-ui focus:bg-surface-hover focus:text-fg"
            onSelect={() => setTimeout(() => onStartEdit(item.id), 80)}
          >
            <Pencil className="size-3.5 text-fg-muted" />
            {t("tree.rename")}
          </ContextMenuItem>
        )}
        {held ? null : isMultiSelection ? (
          <ContextMenuItem
            className="flex items-center gap-2 text-ui text-danger focus:bg-danger/10 focus:text-danger"
            onSelect={() => {
              if (onDeleteMany) {
                const ids = getSelectedIds?.() ?? [item.id]
                onDeleteMany(ids.length > 0 ? ids : [item.id])
              } else {
                onDelete?.(item.id)
              }
            }}
          >
            <Trash2 className="size-3.5" />
            {t("tree.deleteSelected", { count: multiSelectCount })}
          </ContextMenuItem>
        ) : (
          <>
            <ContextMenuItem
              className="flex items-center gap-2 text-ui focus:bg-surface-hover focus:text-fg"
              onSelect={() => onDelete?.(item.id, "archive")}
            >
              <Archive className="size-3.5 text-fg-muted" />
              {t("tree.archive")}
            </ContextMenuItem>
            <ContextMenuItem
              className="flex items-center gap-2 text-ui text-danger focus:bg-danger/10 focus:text-danger"
              onSelect={() => onDelete?.(item.id)}
            >
              <Trash2 className="size-3.5" />
              {t("tree.delete")}
            </ContextMenuItem>
          </>
        )}
        {!isMultiSelection && contributedMenuItems.length > 0 && (
          <>
            <ContextMenuSeparator />
            {contributedMenuItems.map((entry) => {
              const Icon = entry.icon
              return (
                <ContextMenuItem
                  key={entry.id}
                  className="flex items-center gap-2 text-ui focus:bg-surface-hover focus:text-fg"
                  onSelect={() => entry.onSelect(item)}
                >
                  {Icon && <Icon className="size-3.5 text-fg-muted" />}
                  {entry.label}
                </ContextMenuItem>
              )
            })}
          </>
        )}
      </ContextMenuContent>
    )

    const attachDialog = (
      <Dialog
        open={pendingAttach !== null}
        onOpenChange={(open) => {
          if (!open) setPendingAttach(null)
        }}
      >
        <DialogContent
          showCloseButton={false}
          className="w-72 border-line bg-surface-overlay p-4 text-fg sm:max-w-xs"
          onKeyDown={(e) => {
            if (isEnterKey(e)) {
              e.preventDefault()
              if (pendingAttach) {
                onAttachLayer?.(item.id, pendingAttach)
                setPendingAttach(null)
              }
            }
          }}
        >
          <p className="text-ui leading-snug">
            {pendingAttach === "canvas"
              ? t("tree.confirmAttachCanvas", { name: item.name })
              : pendingAttach === "database"
                ? t("tree.confirmAttachDatabase", { name: item.name })
                : pendingAttach === "sketch"
                  ? t("tree.confirmAttachSketch", { name: item.name })
                  : t("tree.confirmAttachNote", { name: item.name })}
          </p>
          <div className="mt-1 flex justify-end gap-2">
            <Button
              variant="outline"
              size={null}
              type="button"
              className="h-auto min-w-0 shrink text-left whitespace-normal rounded border-line bg-transparent px-2.5 py-1 text-xs font-normal shadow-none hover:bg-surface-raised dark:border-line dark:bg-transparent dark:hover:bg-surface-raised"
              onClick={() => setPendingAttach(null)}
            >
              {t("tree.cancel")}
            </Button>
            <Button
              variant={null}
              size={null}
              type="button"
              autoFocus
              className="h-auto min-w-0 shrink text-left whitespace-normal rounded bg-fg px-2.5 py-1 text-xs text-surface hover:bg-fg/90"
              onClick={() => {
                if (pendingAttach) {
                  onAttachLayer?.(item.id, pendingAttach)
                  setPendingAttach(null)
                }
              }}
            >
              {t("tree.create")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    )

    const buttonCls = cn(
      "amby-density-inline-padding-left amby-tree-row flex w-full items-center gap-1.5 rounded pl-0 py-1 pr-[23px] text-left text-ui focus-visible:outline-hidden focus-visible:ring-1 focus-visible:ring-focus",
      // Hover stays a step lighter than selection, so a hovered row never reads as selected.
      isSelected ? "bg-surface-hover" : "hover:bg-surface-hover/60",
      isEditing &&
        "relative bg-surface outline-solid outline-1 -outline-offset-1 outline-accent/60 hover:bg-surface",
      isDragSource && "opacity-40",
    )
    const selectedAttr = isSelected ? { "data-tree-selected": "true" } : {}
    const mainIconClassName = "amby-tree-main-icon text-fg-muted"
    const folderIconNode = hasChildren ? (
      <span className="amby-tree-folder-icon relative inline-flex size-4 shrink-0 items-center justify-center">
        <TreeItemIcon item={item} className={mainIconClassName} />
        <IconButton
          size="icon-xs"
          variant={null}
          type="button"
          tabIndex={-1}
          className="amby-tree-folder-toggle absolute inset-0 z-10 size-4 rounded-sm text-fg-muted hover:text-fg focus-visible:ring-focus"
          label={isOpen ? t("tree.collapse") : t("tree.expand")}
          onPointerDown={(event) => event.stopPropagation()}
          onMouseDown={(event) => event.preventDefault()}
          onClick={(event) => {
            event.stopPropagation()
            onToggleOpen(item.id)
          }}
        >
          <span className={cn("flex", isOpen && "rotate-90")}>
            <ChevronRight className="size-3" />
          </span>
        </IconButton>
      </span>
    ) : null

    // ── Folder / bundle-file row (has children) ─────────────────────────────────
    if (hasChildren) {
      return (
        <>
          <div
            data-drag-target={item.id}
            data-drag-target-path={canReceiveDrop ? item.path : undefined}
            data-tree-reorder-target={item.id}
            data-tree-reorder-target-path={item.path}
            data-tree-move-target={canReceiveMove ? item.id : undefined}
            className={cn(isDragTarget && "rounded bg-surface-hover ring-1 ring-inset ring-focus")}
          >
            <ContextMenu>
              <ContextMenuTrigger
                asChild
                onPointerDown={(event) => {
                  if (
                    event.pointerType === "touch" &&
                    event.currentTarget.closest("[data-mobile-panel]")
                  )
                    event.stopPropagation()
                }}
              >
                <div
                  className={buttonCls}
                  style={
                    {
                      paddingLeft,
                      "--amby-density-padding-left": `${paddingLeft}px`,
                    } as React.CSSProperties
                  }
                  title={folderContentsTooltip}
                  data-tooltip-side={folderContentsTooltip ? "right" : undefined}
                  onContextMenu={handleContextMenu}
                  onMouseDown={handleMiddleMouseDown}
                  onAuxClick={handleAuxClick}
                  onClick={(event) => {
                    // Keep clicks on the toggle and the item action button
                    // out of the row-level selection handler.
                    if (!isEditing && !(event.target as HTMLElement).closest("button")) {
                      onSelect(item.id, event)
                    }
                  }}
                  {...selectedAttr}
                >
                  {folderIconNode}
                  {isEditing ? (
                    <div
                      data-tree-item-id={item.id}
                      role="treeitem"
                      aria-level={level + 1}
                      aria-expanded={isOpen}
                      aria-selected={isSelected}
                      tabIndex={-1}
                      className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                      {...selectedAttr}
                    >
                      {nameNode}
                      {statusNode}
                    </div>
                  ) : (
                    <button
                      type="button"
                      draggable={false}
                      data-tree-item-id={item.id}
                      role="treeitem"
                      aria-level={level + 1}
                      aria-expanded={isOpen}
                      aria-selected={isSelected}
                      tabIndex={isKeyboardFocused ? 0 : -1}
                      onFocus={() => onKeyboardFocus(item.id)}
                      onPointerDown={handlePointerDown}
                      onClick={(event) => onSelect(item.id, event)}
                      className={
                        /* The label and status share one focusable tree item. */ "flex min-w-0 flex-1 items-center gap-1.5 text-left"
                      }
                      {...selectedAttr}
                    >
                      {nameNode}
                      {statusNode}
                    </button>
                  )}
                </div>
              </ContextMenuTrigger>
              {ctxItems}
            </ContextMenu>
          </div>
          {attachDialog}
        </>
      )
    }

    // ── Leaf file / canvas row ──────────────────────────────────────────────────
    return (
      <>
        <ContextMenu>
          <ContextMenuTrigger
            asChild
            onPointerDown={(event) => {
              if (
                event.pointerType === "touch" &&
                event.currentTarget.closest("[data-mobile-panel]")
              )
                event.stopPropagation()
            }}
          >
            <div
              data-drag-target={item.id}
              data-drag-target-path={canReceiveDrop ? item.path : undefined}
              data-tree-reorder-target={item.id}
              data-tree-reorder-target-path={item.path}
              data-tree-move-target={canReceiveMove ? item.id : undefined}
              className={cn(
                isDragTarget && "rounded bg-surface-hover ring-1 ring-inset ring-focus",
              )}
              title={folderContentsTooltip}
              onContextMenu={handleContextMenu}
            >
              {isEditing ? (
                <div
                  data-tree-item-id={item.id}
                  role="treeitem"
                  aria-level={level + 1}
                  aria-selected={isSelected}
                  tabIndex={-1}
                  className={buttonCls}
                  style={
                    {
                      paddingLeft,
                      "--amby-density-padding-left": `${paddingLeft}px`,
                    } as React.CSSProperties
                  }
                  {...selectedAttr}
                >
                  <TreeItemIcon item={item} className={mainIconClassName} />
                  {nameNode}
                  {statusNode}
                </div>
              ) : (
                <button
                  type="button"
                  draggable={false}
                  data-tree-item-id={item.id}
                  role="treeitem"
                  aria-level={level + 1}
                  aria-selected={isSelected}
                  tabIndex={isKeyboardFocused ? 0 : -1}
                  onFocus={() => onKeyboardFocus(item.id)}
                  onPointerDown={handlePointerDown}
                  onMouseDown={handleMiddleMouseDown}
                  onAuxClick={handleAuxClick}
                  onClick={(event) => onSelect(item.id, event)}
                  className={
                    /* The whole leaf row handles selection, drag, and middle-click. */ buttonCls
                  }
                  style={
                    {
                      paddingLeft,
                      "--amby-density-padding-left": `${paddingLeft}px`,
                    } as React.CSSProperties
                  }
                  {...selectedAttr}
                >
                  <TreeItemIcon item={item} className={mainIconClassName} />
                  {nameNode}
                  {statusNode}
                </button>
              )}
            </div>
          </ContextMenuTrigger>
          {ctxItems}
        </ContextMenu>
        {attachDialog}
      </>
    )
  },
  (prev, next) =>
    prev.item === next.item &&
    prev.level === next.level &&
    prev.isSelected === next.isSelected &&
    prev.multiSelectCount === next.multiSelectCount &&
    prev.getSelectedIds === next.getSelectedIds &&
    prev.isKeyboardFocused === next.isKeyboardFocused &&
    prev.isOpen === next.isOpen &&
    prev.held === next.held &&
    prev.isEditing === next.isEditing &&
    prev.renameHint === next.renameHint &&
    prev.onToggleOpen === next.onToggleOpen &&
    prev.onStartEdit === next.onStartEdit &&
    prev.onFinishEdit === next.onFinishEdit &&
    prev.onSelect === next.onSelect &&
    prev.onDelete === next.onDelete &&
    prev.onDeleteMany === next.onDeleteMany &&
    prev.onNewFile === next.onNewFile &&
    prev.onNewFolder === next.onNewFolder &&
    prev.onNewSketch === next.onNewSketch &&
    prev.onNewDatabase === next.onNewDatabase &&
    prev.onAttachCanvas === next.onAttachCanvas &&
    prev.onAttachSketch === next.onAttachSketch &&
    prev.onOpenInNewTab === next.onOpenInNewTab &&
    prev.onOpenInNewWindow === next.onOpenInNewWindow &&
    prev.onCloneFile === next.onCloneFile &&
    prev.onConvertFolderToNote === next.onConvertFolderToNote &&
    prev.onOpenInExplorer === next.onOpenInExplorer &&
    prev.onSetIcon === next.onSetIcon &&
    prev.onContextMenuSelect === next.onContextMenuSelect &&
    prev.onPtrDragStart === next.onPtrDragStart &&
    prev.isPtrDragSource === next.isPtrDragSource &&
    prev.isPtrDragTarget === next.isPtrDragTarget &&
    (prev.favorites === next.favorites ||
      Boolean(prev.favorites?.has(prev.item.id)) === Boolean(next.favorites?.has(next.item.id))) &&
    prev.onToggleFavorite === next.onToggleFavorite &&
    prev.linkedLayersByDoc === next.linkedLayersByDoc &&
    prev.onAttachLayer === next.onAttachLayer &&
    prev.supernotesEnabled === next.supernotesEnabled &&
    prev.canCreateDatabaseLayer === next.canCreateDatabaseLayer &&
    prev.canvasEnabled === next.canvasEnabled &&
    prev.sketchEnabled === next.sketchEnabled,
)
