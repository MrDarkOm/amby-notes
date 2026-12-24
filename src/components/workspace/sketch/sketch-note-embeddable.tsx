"use client"

import * as React from "react"
import { FileText, FileX } from "lucide-react"
import {
  cn,
  renderNoteCardHtml,
  toRelativeVaultPath,
  TreeIcon,
  useT,
  useViewStateStore,
} from "@amby/plugin-api"
import { SKETCH_PLUGIN_ID } from "./sketch-constants"

export interface SketchNoteEmbeddableProps {
  notePath: string
  vault?: string | null
  readFile?: (relPath: string) => Promise<string>
  onOpenNote?: (file: string) => void
}

/** The name of the note: the last part of the path without its extension. */
function pathStem(path: string): string {
  return (path.split(/[\\/]/u).pop() ?? path).replace(/\.[^.]+$/u, "")
}

export const SketchNoteEmbeddable = React.memo(function SketchNoteEmbeddable({
  notePath,
  vault,
  readFile,
  onOpenNote,
}: SketchNoteEmbeddableProps) {
  const { t } = useT(SKETCH_PLUGIN_ID)
  const title = notePath ? pathStem(notePath) : ""

  const [previewState, setPreviewState] = React.useState<{
    loading: boolean
    exists: boolean
    html: string
    hasHeading: boolean
  }>({
    loading: Boolean(notePath),
    exists: true,
    html: "",
    hasHeading: false,
  })

  const iconOverride = useViewStateStore(
    (s) => s.iconOverrides[notePath] ?? s.iconOverrides[title] ?? undefined,
  )

  React.useEffect(() => {
    if (!notePath || !readFile) {
      setPreviewState({ loading: false, exists: true, html: "", hasHeading: false })
      return
    }

    let cancelled = false
    readFile(toRelativeVaultPath(notePath, vault))
      .then((raw) => {
        if (cancelled) return
        const body = raw.replace(/^---[\s\S]*?---\n?/u, "").trim()
        // Check if markdown already starts with an H1 or H2 title
        const hasHeading = /^#{1,2}\s+/m.test(body)
        const rendered = renderNoteCardHtml(body)
        setPreviewState({ loading: false, exists: true, html: rendered, hasHeading })
      })
      .catch(() => {
        if (cancelled) return
        setPreviewState({ loading: false, exists: false, html: "", hasHeading: false })
      })

    return () => {
      cancelled = true
    }
  }, [notePath, vault, readFile])

  const handleOpen = (e?: React.MouseEvent) => {
    e?.stopPropagation()
    if (notePath && previewState.exists) {
      onOpenNote?.(notePath)
    }
  }

  return (
    <div
      className={cn(
        "group relative flex h-full w-full flex-col overflow-hidden text-fg select-none p-4",
        !previewState.exists && "text-danger",
      )}
      onDoubleClick={handleOpen}
      title={notePath}
    >
      {/* Title with icon if not already starting with H1/H2 */}
      {!previewState.hasHeading && previewState.exists && (
        <div className="mb-2 flex items-center gap-1.5 pr-6 shrink-0">
          {iconOverride ? (
            <TreeIcon icon={iconOverride} className="size-4 shrink-0" />
          ) : (
            <FileText className="size-4 shrink-0 text-accent" />
          )}
          <h2 className="truncate text-base font-bold leading-tight tracking-tight text-fg">
            {title || t("canvas.noteNotSelected")}
          </h2>
        </div>
      )}

      {/* Content Preview (Scrollable, full markdown, no truncation) */}
      <div className="flex-1 overflow-y-auto overflow-x-hidden scrollbar-thin nowheel min-h-0">
        {!previewState.exists ? (
          <div className="flex h-full flex-col items-center justify-center gap-1.5 text-center text-xs text-danger py-4">
            <FileX className="size-5" />
            <span className="font-semibold">{t("canvas.fileNotFound")}</span>
            <span className="truncate max-w-[90%] text-3xs text-fg-muted">{notePath}</span>
          </div>
        ) : previewState.loading ? (
          <div className="flex h-full items-center justify-center text-xs text-fg-muted">
            {t("canvas.loadingNote")}
          </div>
        ) : previewState.html ? (
          <div
            className="canvas-md text-xs leading-relaxed text-fg/90 space-y-1.5"
            dangerouslySetInnerHTML={{ __html: previewState.html }}
          />
        ) : (
          <div className="flex h-full items-center justify-center text-xs text-fg-muted">
            {notePath ? t("canvas.doubleClickOpen") : t("canvas.noteNotSelected")}
          </div>
        )}
      </div>
    </div>
  )
})
