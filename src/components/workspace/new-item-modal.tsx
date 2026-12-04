"use client"

import {
  BookMarked,
  Calendar,
  ChevronDown,
  Database,
  Feather,
  FileText,
  Files,
  FolderPlus,
  LayoutGrid,
  PenLine,
} from "lucide-react"
import { useTranslation } from "react-i18next"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import type { CreateChoice } from "./creative/chooser-options"
import { useCreativeNavStore } from "./creative/creative-nav-store"

interface NewItemModalProps {
  open: boolean
  onClose: () => void
  onCreateNote: () => void
  onCreateFolder: () => void
  onCreateCanvas: () => void
  onCreateSketch: () => void
  onCreateDatabase?: () => void
  /** A note from a template; offered next to the note while the Templates module is on. */
  onCreateFromTemplate?: () => void
  /** Today's note; offered next to the note while the Daily notes module is on. */
  onCreateDaily?: () => void
  canCreateDatabase?: boolean
  canvasEnabled?: boolean
  sketchEnabled?: boolean
  creativeEnabled?: boolean
}

const SURFACE =
  "rounded-lg border border-border bg-card/60 hover:border-primary/40 hover:bg-accent/50"

const ROW = `flex items-start gap-3 p-3 text-left ${SURFACE}`

const TILE = `flex min-w-0 flex-col items-center justify-center gap-1.5 px-2 py-3 text-center text-muted-foreground hover:text-foreground ${SURFACE}`

export function NewItemModal({
  open,
  onClose,
  onCreateNote,
  onCreateFolder,
  onCreateCanvas,
  onCreateSketch,
  onCreateDatabase,
  onCreateFromTemplate,
  onCreateDaily,
  canCreateDatabase = false,
  canvasEnabled = true,
  sketchEnabled = true,
  creativeEnabled = false,
}: NewItemModalProps) {
  const { t } = useTranslation()
  const creativeOptions = useCreativeNavStore((state) => state.chooserOptions)
  const run = (action: () => void) => {
    onClose()
    action()
  }
  const runCreative = (choice: CreateChoice) => {
    onClose()
    useCreativeNavStore.getState().requestChoice(choice)
  }
  // What a switched-off module would create is not offered at all.
  const items = [
    { id: "folder", icon: FolderPlus, desc: t("newItem.folderDesc"), run: onCreateFolder },
    canvasEnabled
      ? { id: "canvas", icon: LayoutGrid, desc: t("newItem.canvasDesc"), run: onCreateCanvas }
      : null,
    sketchEnabled
      ? { id: "sketch", icon: PenLine, desc: t("newItem.sketchDesc"), run: onCreateSketch }
      : null,
    canCreateDatabase && onCreateDatabase
      ? { id: "database", icon: Database, desc: t("newItem.databaseDesc"), run: onCreateDatabase }
      : null,
  ].filter((item) => item !== null)
  // The kinds of note sit beside the note itself: from a template, and today's note.
  const noteKinds = [
    onCreateFromTemplate
      ? {
          id: "template",
          icon: Files,
          label: t("newItem.template"),
          short: t("newItem.templateShort"),
          run: onCreateFromTemplate,
        }
      : null,
    onCreateDaily
      ? {
          id: "daily",
          icon: Calendar,
          label: t("newItem.daily"),
          short: t("newItem.dailyShort"),
          run: onCreateDaily,
        }
      : null,
  ].filter((kind) => kind !== null)

  const referenceOptions = creativeEnabled
    ? creativeOptions.filter((option) => option.group === "reference")
    : []
  const directCreativeOptions = creativeEnabled
    ? creativeOptions.filter((option) => option.group !== "reference")
    : []
  const creativeTileCount = (referenceOptions.length > 0 ? 1 : 0) + directCreativeOptions.length
  const creativeColumns = Math.max(1, Math.min(4, creativeTileCount))

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="w-[calc(100vw-2rem)] max-w-md border-border bg-background text-foreground">
        <DialogHeader>
          <DialogTitle>{t("newItem.title")}</DialogTitle>
        </DialogHeader>
        <div className="flex max-h-[75vh] flex-col gap-3 overflow-y-auto">
          <div className="flex gap-2">
            <button type="button" onClick={() => run(onCreateNote)} className={`${ROW} flex-1`}>
              <FileText className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="truncate text-sm font-medium">{t("newItem.note")}</span>
                <span className="truncate text-xs text-muted-foreground">
                  {t("newItem.noteDesc")}
                </span>
              </span>
            </button>
            {noteKinds.map(({ id, icon: Icon, label, short, run: action }) => (
              <button
                key={id}
                type="button"
                title={label}
                aria-label={label}
                data-new-item={id}
                onClick={() => run(action)}
                className={`flex w-16 shrink-0 flex-col items-center justify-center gap-1 px-1 text-muted-foreground hover:text-foreground ${SURFACE}`}
              >
                <Icon className="size-4" />
                <span className="max-w-full truncate text-[11px] leading-none">{short}</span>
              </button>
            ))}
          </div>

          {items.length > 0 && (
            <div
              className="grid gap-2"
              style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}
            >
              {items.map(({ id, icon: Icon, desc, run: action }) => (
                <button
                  key={id}
                  type="button"
                  data-new-item={id}
                  title={desc}
                  onClick={() => run(action)}
                  className={TILE}
                >
                  <Icon className="size-4 shrink-0" />
                  <span className="max-w-full truncate text-xs font-medium text-foreground">
                    {t(`newItem.${id}`)}
                  </span>
                </button>
              ))}
            </div>
          )}

          {creativeTileCount > 0 && (
            <div className="flex flex-col gap-2 border-t border-border/70 pt-3">
              <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                <Feather className="size-3.5 shrink-0" />
                <span>{t("filesPanel.sectionWorkshop")}</span>
              </div>
              <div
                className="grid gap-2"
                style={{ gridTemplateColumns: `repeat(${creativeColumns}, minmax(0, 1fr))` }}
              >
                {directCreativeOptions.map(({ value, icon: Icon, title, hint }) => (
                  <button
                    key={value}
                    type="button"
                    aria-label={title}
                    title={hint}
                    data-new-item={`creative:${value}`}
                    onClick={() => runCreative(value)}
                    className={TILE}
                  >
                    <Icon className="size-4 shrink-0" />
                    <span className="line-clamp-2 max-w-full text-xs font-medium leading-tight text-foreground">
                      {title}
                    </span>
                  </button>
                ))}
                {referenceOptions.length > 0 && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button
                        type="button"
                        data-new-item="creative:reference"
                        title={t("newItem.referenceItem")}
                        className={TILE}
                      >
                        <BookMarked className="size-4 shrink-0" />
                        <span className="flex max-w-full items-center gap-0.5 text-xs font-medium leading-tight text-foreground">
                          <span className="line-clamp-2">{t("newItem.referenceItem")}</span>
                          <ChevronDown className="size-3 shrink-0 text-muted-foreground" />
                        </span>
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent
                      align="end"
                      className="w-56 border-border bg-popover text-foreground"
                    >
                      {referenceOptions.map(({ value, icon: Icon, title, hint }) => (
                        <DropdownMenuItem
                          key={value}
                          title={hint}
                          className="flex items-center gap-2 text-[13px]"
                          onSelect={() => runCreative(value)}
                        >
                          <Icon className="size-3.5 shrink-0 text-muted-foreground" />
                          <span className="truncate">{title}</span>
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </div>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
