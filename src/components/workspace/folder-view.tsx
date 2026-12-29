"use client"

import { AnchoredPanel } from "@/components/ui/fitted-panel"
import { MotionIconButton } from "@/components/ui/icon-button"
import { Button } from "@/components/ui/button"
import * as React from "react"
import { useTranslation } from "react-i18next"
import { Database, Folder, FolderPlus, LayoutGrid, PenTool, Plus, Search } from "lucide-react"
import { motion } from "motion/react"
import { compareNames } from "@/lib/sort-names"
import { cn } from "@/lib/utils"
import { motionTransitions } from "@/lib/motion-config"
import { CompositeNoteIcon } from "@/themes/composite-note-icon"
import { IconValue } from "./icon-value"
import type { TreeItem } from "./sidebar-tree"
import { countFolderContents } from "./folder-view-utils"
import { EmojiPickerPanel } from "./tiptap/EmojiPickerPanel"
import { TreeItemIcon } from "./tree/tree-icons"
import { RenameHint } from "./notices/rename-hint"
import { isEnterKey } from "@/lib/keyboard"
import { renameFailureText, type RenameOutcome } from "./file-actions/rename-outcome"

interface FolderViewProps {
  folder: TreeItem
  onOpenItem: (id: string) => void
  onOpenInNewTab?: (id: string) => void
  onNewNote: (parentId: string | null) => void
  onNewFolder: (parentId: string | null) => void
  onConvertToNote?: (folderId: string) => void
  /** Focus mode has no gap under the panel. */
  isFocusMode?: boolean
  onIconChange: (icon: string) => void
  /** Renames the folder from its title, as the tree does. */
  onRename?: (id: string, newName: string) => Promise<RenameOutcome>
}

/** What each card is, under its name; any other kind of file reads as a note. */
const KIND_LABELS: Partial<Record<string, string>> = {
  canvas: "folderView.canvas",
  sketch: "folderView.sketch",
  database: "folderView.database",
}

function itemIcon(item: TreeItem) {
  const customIcon =
    item.icon &&
    ![
      "folder",
      "file",
      "canvas",
      "sketch",
      "database",
      "supernote",
      "supercanvas",
      "supersketch",
      "superdatabase",
    ].includes(item.icon)
  if (customIcon) return <IconValue value={item.icon} className="size-5" />
  if (item.type === "folder") return <Folder className="size-5" />
  if (item.type === "canvas") return <LayoutGrid className="size-5" />
  if (item.type === "sketch") return <PenTool className="size-5" />
  if (item.type === "database") return <Database className="size-5" />
  return <TreeItemIcon item={item} className="size-5" />
}

export function FolderView({
  folder,
  onOpenItem,
  onOpenInNewTab,
  onNewNote,
  onNewFolder,
  onConvertToNote,
  onIconChange,
  onRename,
  isFocusMode,
}: FolderViewProps) {
  const { t, i18n } = useTranslation()
  const bundleFolder = folder.children?.some((item) => item.bundleMember)
  const destination = bundleFolder ? folder.path : folder.id
  const [query, setQuery] = React.useState("")
  const [iconPickerOpen, setIconPickerOpen] = React.useState(false)
  const iconTriggerRef = React.useRef<HTMLDivElement>(null)
  const children = React.useMemo(() => folder.children ?? [], [folder.children])
  const counts = React.useMemo(() => countFolderContents(folder), [folder])
  const visibleItems = React.useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase(i18n.language)
    return [...children]
      .filter((item) => item.name.toLocaleLowerCase(i18n.language).includes(normalizedQuery))
      .sort((a, b) => {
        if (a.type === "folder" && b.type !== "folder") return -1
        if (a.type !== "folder" && b.type === "folder") return 1
        return compareNames(a.name, b.name)
      })
  }, [children, i18n.language, query])

  React.useEffect(() => setQuery(""), [folder.id])

  return (
    // The same panel as a note, so the selected tab joins its surface.
    <div
      className={cn(
        "amby-workspace-surface relative mt-0 flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-line/80 bg-editor-bg",
        !isFocusMode && "mb-2",
      )}
      style={{ boxShadow: "var(--shadow-editor-surface)" }}
    >
      <div className="flex min-h-0 flex-1 overflow-auto" data-folder-scroll="">
        <div className="mx-auto flex w-full max-w-5xl flex-col px-8 py-10 md:px-12">
          <header className="mb-8 flex flex-wrap items-start justify-between gap-5">
            <div className="min-w-0">
              <div ref={iconTriggerRef} className="relative mb-3 w-fit">
                <MotionIconButton
                  variant={null}
                  size="icon-lg"
                  label={t("docEditor.changeIcon")}
                  className="size-12 rounded-2xl bg-surface-hover text-fg focus-visible:ring-focus"
                  whileTap={{ scale: 0.96 }}
                  transition={motionTransitions.default}
                  onClick={() => setIconPickerOpen((open) => !open)}
                >
                  {folder.icon &&
                  ![
                    "folder",
                    "file",
                    "canvas",
                    "sketch",
                    "supernote",
                    "supercanvas",
                    "supersketch",
                  ].includes(folder.icon) ? (
                    <IconValue value={folder.icon} className="size-7" />
                  ) : (
                    <Folder className="size-7 text-warning-fg" strokeWidth={1.8} />
                  )}
                </MotionIconButton>
                {iconPickerOpen && (
                  <AnchoredPanel className="absolute z-dropdown">
                    <EmojiPickerPanel
                      triggerRef={iconTriggerRef}
                      onSelect={(icon) => {
                        onIconChange(icon.native)
                        setIconPickerOpen(false)
                      }}
                      onClear={() => {
                        onIconChange("folder")
                        setIconPickerOpen(false)
                      }}
                      onClose={() => setIconPickerOpen(false)}
                    />
                  </AnchoredPanel>
                )}
              </div>
              <FolderTitle
                key={folder.id}
                name={folder.name}
                onRename={onRename ? (name) => onRename(folder.id, name) : undefined}
              />
              <p className="mt-2 text-sm text-fg-muted">
                {t("folderView.summary", { notes: counts.notes, folders: counts.folders })}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {onConvertToNote && !bundleFolder && (
                <Button
                  variant="outline"
                  size={null}
                  type="button"
                  className="border-line bg-surface-raised shadow-none dark:border-line dark:bg-surface-raised dark:hover:bg-surface-hover h-auto min-h-9 min-w-0 shrink rounded-lg px-3 py-1 text-left font-normal whitespace-normal"
                  onClick={() => onConvertToNote(folder.id)}
                >
                  <CompositeNoteIcon className="size-4" />
                  {t("folderView.convertToSupernote")}
                </Button>
              )}
              <Button
                variant="outline"
                size={null}
                type="button"
                className="border-line bg-surface-raised shadow-none dark:border-line dark:bg-surface-raised dark:hover:bg-surface-hover h-auto min-h-9 min-w-0 shrink rounded-lg px-3 py-1 text-left font-normal whitespace-normal"
                onClick={() => onNewFolder(destination)}
              >
                <FolderPlus className="size-4" />
                {t("folderView.newFolder")}
              </Button>
              <Button
                variant="default"
                size={null}
                type="button"
                className="h-auto min-h-9 min-w-0 shrink rounded-lg px-3 py-1 text-left font-normal whitespace-normal"
                onClick={() => onNewNote(destination)}
              >
                <Plus className="size-4" />
                {t("folderView.newNote")}
              </Button>
            </div>
          </header>

          <div className="relative mb-5">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-fg-muted" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t("folderView.search")}
              className="amby-inset-icon-input h-10 w-full rounded-xl border border-line bg-surface-raised pl-10 pr-4 text-sm text-fg outline-hidden placeholder:text-fg-muted focus:ring-1 focus:ring-focus/40"
            />
          </div>

          {visibleItems.length > 0 ? (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {visibleItems.map((item) => {
                const nested = item.type === "folder" ? countFolderContents(item) : null
                return (
                  <motion.button
                    key={item.id}
                    type="button"
                    onClick={() => onOpenItem(item.id)}
                    onMouseDown={(event) => {
                      if (event.button === 1 && onOpenInNewTab) event.preventDefault()
                    }}
                    onAuxClick={(event) => {
                      if (event.button !== 1 || !onOpenInNewTab) return
                      event.preventDefault()
                      event.stopPropagation()
                      onOpenInNewTab(item.id)
                    }}
                    className={
                      /* The full folder-view card opens the item and supports middle-click. */ "group flex min-h-24 items-start gap-3 rounded-xl border border-line bg-surface-raised p-4 text-left hover:border-focus/40 hover:bg-surface-hover/50"
                    }
                    whileTap={{ scale: 0.99 }}
                    transition={motionTransitions.default}
                  >
                    <span
                      className={cn(
                        "flex size-9 shrink-0 items-center justify-center rounded-lg bg-surface-hover text-fg-muted group-hover:text-fg",
                        item.type === "folder" && "text-warning-fg",
                      )}
                    >
                      {itemIcon(item)}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-fg">
                        {item.name.replace(/\.md$/iu, "")}
                      </span>
                      <span className="mt-1 block text-xs text-fg-muted">
                        {nested
                          ? t("folderView.itemSummary", {
                              notes: nested.notes,
                              folders: nested.folders,
                            })
                          : t(KIND_LABELS[item.type] ?? "folderView.note")}
                      </span>
                    </span>
                  </motion.button>
                )
              })}
            </div>
          ) : (
            <div className="flex min-h-56 flex-col items-center justify-center rounded-2xl border border-dashed border-line bg-surface-raised/40 px-6 text-center">
              <Folder className="mb-3 size-8 text-fg-muted" />
              <p className="text-sm font-medium text-fg">
                {query ? t("folderView.noResults") : t("folderView.empty")}
              </p>
              <p className="mt-1 max-w-sm text-xs leading-relaxed text-fg-muted">
                {query ? t("folderView.noResultsHint") : t("folderView.emptyHint")}
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

/** The folder's name; typing a new one renames the folder, and a refused name says why under it. */
function FolderTitle({
  name,
  onRename,
}: {
  name: string
  onRename?: (name: string) => Promise<RenameOutcome>
}) {
  const [value, setValue] = React.useState(name)
  const [refused, setRefused] = React.useState<{ name: string; text: string } | null>(null)
  const busy = React.useRef(false)
  React.useEffect(() => setValue(name), [name])

  if (!onRename) {
    return (
      <h1 className="w-fit max-w-full truncate text-3xl font-semibold tracking-tight text-fg">
        {name}
      </h1>
    )
  }

  async function commit(): Promise<boolean> {
    const trimmed = value.trim()
    if (busy.current) return false
    if (!trimmed || trimmed === name || trimmed === refused?.name) {
      setValue(name)
      setRefused(null)
      return true
    }
    busy.current = true
    try {
      const text = renameFailureText(await onRename!(trimmed))
      if (text) {
        setRefused({ name: trimmed, text })
        return false
      }
      setRefused(null)
      return true
    } finally {
      busy.current = false
    }
  }

  const hint = refused && value.trim() === refused.name ? refused.text : null
  return (
    <div className="relative">
      {/* Still the page's heading, so screen readers and page outlines find the folder's name. */}
      <h1 aria-label={name} className="m-0">
        <input
          value={value}
          aria-label={name}
          aria-invalid={hint ? true : undefined}
          aria-describedby={hint ? "folder-title-rename-hint" : undefined}
          onChange={(event) => setValue(event.target.value)}
          onBlur={() => void commit()}
          onKeyDown={(event) => {
            if (isEnterKey(event)) {
              event.preventDefault()
              const input = event.currentTarget
              void commit().then((closed) => closed && input.blur())
            }
            if (event.key === "Escape") {
              setValue(name)
              setRefused(null)
              event.currentTarget.blur()
            }
          }}
          className="w-full min-w-0 cursor-text truncate border-0 bg-transparent p-0 text-3xl font-semibold tracking-tight text-fg outline-hidden"
        />
      </h1>
      {hint && (
        <RenameHint
          id="folder-title-rename-hint"
          text={hint}
          className="absolute left-0 top-full z-10 mt-1 max-w-full"
        />
      )}
    </div>
  )
}
