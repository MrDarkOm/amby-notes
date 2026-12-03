"use client"

import * as React from "react"
import { motion } from "motion/react"
import { useTranslation } from "react-i18next"
import type { DatabaseRow } from "@/lib/storage"
import type { RenameOutcome } from "../file-actions/rename-outcome"
import type { DocumentEditorProps } from "../document-editor"
import { useDocStore, type Document } from "../use-doc-store"
import { useViewStateStore } from "../use-view-state-store"
import { WorkspaceSurfacePortalContext } from "../editor/workspace-surface-context"
import { reportOperationError } from "@/lib/operation-errors"

const PeekDocumentEditor = React.lazy(() =>
  import("../document-editor").then((module) => ({ default: module.DocumentEditor })),
)

export interface PeekRowEditorProps {
  row: DatabaseRow
  vault?: string
  propertiesSection?: React.ReactNode
  headerLeftControls?: React.ReactNode
  headerTrailingControls?: React.ReactNode
  /** Delays mounting the heavy rich editor on first open so the GPU slide-in stays jank-free. */
  deferMountMs?: number
  onRenameTitle?: (newName: string) => Promise<RenameOutcome | void> | void
  getDocumentProps?: (doc: Document) => Partial<DocumentEditorProps>
  onLoad: (row: DatabaseRow) => Promise<Document>
  onContentChange?: (fileId: string, content: string) => void
}

export function PeekRowEditor({
  row,
  vault,
  propertiesSection,
  headerLeftControls,
  headerTrailingControls,
  deferMountMs = 0,
  onRenameTitle,
  getDocumentProps,
  onLoad,
  onContentChange,
}: PeekRowEditorProps) {
  const { t } = useTranslation()
  const document = useDocStore((state) => state.openDocs[row.noteId] ?? null)
  const fileIcon = useViewStateStore((state) => state.iconOverrides[row.noteId])
  const surfacePortal = React.useContext(WorkspaceSurfacePortalContext)
  const [error, setError] = React.useState<string | null>(null)
  const [mountReady, setMountReady] = React.useState(() => {
    if (deferMountMs <= 0) return true
    if (
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    ) {
      return true
    }
    return false
  })

  React.useEffect(() => {
    if (mountReady) return
    const timer = window.setTimeout(() => {
      React.startTransition(() => setMountReady(true))
    }, deferMountMs)
    return () => window.clearTimeout(timer)
  }, [deferMountMs, mountReady])

  const onLoadRef = React.useRef(onLoad)
  const rowRef = React.useRef(row)
  React.useEffect(() => {
    onLoadRef.current = onLoad
    rowRef.current = row
  }, [onLoad, row])

  React.useEffect(() => {
    let cancelled = false
    setError(null)
    void onLoadRef.current(rowRef.current).catch((loadError) => {
      if (!cancelled) setError(reportOperationError(loadError))
    })
    return () => {
      cancelled = true
    }
  }, [row.noteId])

  const placeholderShell = (statusNode: React.ReactNode) => (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {(headerLeftControls || headerTrailingControls) && (
        <div className="flex h-10 shrink-0 items-center justify-between gap-2 px-2">
          <div className="flex min-w-0 items-center gap-0.5">{headerLeftControls}</div>
          <div className="flex shrink-0 items-center gap-0.5">{headerTrailingControls}</div>
        </div>
      )}
      <div className="min-w-0 flex-1 overflow-y-auto px-6 py-5 sm:px-8">
        <h1 className="text-[28px] font-bold leading-tight tracking-tight text-foreground">
          {row.title}
        </h1>
        {propertiesSection}
        {statusNode}
      </div>
    </div>
  )

  if (error) {
    return placeholderShell(<p className="mt-3 text-xs text-destructive">{error}</p>)
  }
  if (!mountReady) {
    return placeholderShell(null)
  }
  if (!document) {
    return placeholderShell(
      <p className="mt-3 text-xs text-muted-foreground">{t("databasePeek.loading")}</p>,
    )
  }

  const extraProps = getDocumentProps?.(document)

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.12, ease: "easeOut" }}
      className="flex min-h-0 min-w-0 flex-1 flex-col"
    >
      <React.Suspense
        fallback={placeholderShell(
          <p className="mt-3 text-xs text-muted-foreground">{t("databasePeek.loading")}</p>,
        )}
      >
        <PeekDocumentEditor
          {...extraProps}
          document={document}
          vault={vault}
          fileIcon={extraProps?.fileIcon ?? fileIcon}
          onRenameTitle={onRenameTitle ?? extraProps?.onRenameTitle}
          afterTitle={propertiesSection}
          isFocusMode={extraProps?.isFocusMode ?? surfacePortal?.isFocusMode ?? false}
          onToggleFocusMode={extraProps?.onToggleFocusMode ?? surfacePortal?.onToggleFocusMode}
          hideNavigation={false}
          showHistory={false}
          compactFocusChrome
          headerLeftControls={headerLeftControls}
          headerTrailingControls={headerTrailingControls}
          editorSurfaceOwner="databasePeek"
          onContentChange={(content, sourceDocumentId) =>
            onContentChange?.(sourceDocumentId, content)
          }
        />
      </React.Suspense>
    </motion.div>
  )
}
