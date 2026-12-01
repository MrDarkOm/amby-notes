"use client"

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
        "amby-workspace-surface relative mt-0 flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-border/80 bg-[var(--note-surface)]",
        !isFocusMode && "mb-2",
      )}
      style={{ boxShadow: "var(--note-surface-shadow)" }}
    >
      <div className="flex min-h-0 flex-1 overflow-auto">
        <div className="mx-auto flex w-full max-w-5xl flex-col px-8 py-10 md:px-12">
          <header className="mb-8 flex flex-wrap items-start justify-between gap-5">
            <div className="min-w-0">
              <div ref={iconTriggerRef} className="relative mb-3 w-fit">
                <motion.button
                  type="button"
                  className="flex size-12 items-center justify-center rounded-2xl bg-accent text-foreground focus:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  whileHover={{ scale: 1.05 }}
                  whileTap={{ scale: 0.96 }}
                  transition={motionTransitions.default}
                  title={t("docEditor.changeIcon")}
                  aria-label={t("docEditor.changeIcon")}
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
                    <Folder
                      className="size-7 text-amber-600 dark:text-amber-500"
                      strokeWidth={1.8}
                    />
                  )}
                </motion.button>
                {iconPickerOpen && (
                  <div className="absolute left-0 top-full z-50 mt-1">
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
                      clearLabel={t("tree.resetIcon")}
                      onClose={() => setIconPickerOpen(false)}
                    />
                  </div>
                )}
              </div>
              <h1 className="truncate text-3xl font-semibold tracking-tight text-foreground">
                {folder.name}
              </h1>
              <p className="mt-2 text-sm text-muted-foreground">
                {t("folderView.summary", { notes: counts.notes, folders: counts.folders })}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {onConvertToNote && !bundleFolder && (
                <button
                  type="button"
                  className="inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-card px-3 text-sm text-foreground hover:bg-accent"
                  onClick={() => onConvertToNote(folder.id)}
                >
                  <CompositeNoteIcon className="size-4" />
                  {t("folderView.convertToSupernote")}
                </button>
              )}
              <button
                type="button"
                className="inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-card px-3 text-sm text-foreground hover:bg-accent"
                onClick={() => onNewFolder(destination)}
              >
                <FolderPlus className="size-4" />
                {t("folderView.newFolder")}
              </button>
              <button
                type="button"
                className="inline-flex h-9 items-center gap-2 rounded-lg bg-primary px-3 text-sm text-primary-foreground hover:opacity-90"
                onClick={() => onNewNote(destination)}
              >
                <Plus className="size-4" />
                {t("folderView.newNote")}
              </button>
            </div>
          </header>

          <div className="relative mb-5">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t("folderView.search")}
              className="amby-inset-icon-input h-10 w-full rounded-xl border border-border bg-card pl-10 pr-4 text-sm text-foreground outline-none placeholder:text-muted-foreground focus:ring-1 focus:ring-ring/40"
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
                    className="group flex min-h-24 items-start gap-3 rounded-xl border border-border bg-card p-4 text-left hover:border-ring/40 hover:bg-accent/50"
                    whileHover={{ y: -2 }}
                    whileTap={{ scale: 0.99 }}
                    transition={motionTransitions.default}
                  >
                    <span
                      className={cn(
                        "flex size-9 shrink-0 items-center justify-center rounded-lg bg-accent text-muted-foreground group-hover:text-foreground",
                        item.type === "folder" && "text-amber-600 dark:text-amber-500",
                      )}
                    >
                      {itemIcon(item)}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-foreground">
                        {item.name.replace(/\.md$/iu, "")}
                      </span>
                      <span className="mt-1 block text-xs text-muted-foreground">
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
            <div className="flex min-h-56 flex-col items-center justify-center rounded-2xl border border-dashed border-border bg-card/40 px-6 text-center">
              <Folder className="mb-3 size-8 text-muted-foreground" />
              <p className="text-sm font-medium text-foreground">
                {query ? t("folderView.noResults") : t("folderView.empty")}
              </p>
              <p className="mt-1 max-w-sm text-xs leading-relaxed text-muted-foreground">
                {query ? t("folderView.noResultsHint") : t("folderView.emptyHint")}
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
