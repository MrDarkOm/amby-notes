import * as React from "react"
import type { ReactNode } from "react"
import { buildBreadcrumb } from "./document-breadcrumbs-utils"
import type { TreeItem } from "../sidebar-tree"
import { useMobileChromeStore } from "../mobile/mobile-chrome-store"
import { useDocumentMenuGroups, type DocumentMenuArgs } from "./document-menu"

/**
 * Touch only: the visible primary editor hands the shell what the desktop header and floating
 * controls would have shown (title, crumbs, "⋯" menu groups, undo/redo, notices). It renders nothing
 * and clears the store when it unmounts, so a hidden or closed editor leaves no stale chrome.
 */
export function MobileChromePublisher({
  title,
  treeItems,
  documentId,
  menu,
  canUndo,
  canRedo,
  undo,
  redo,
  notices,
}: {
  title: string | null
  treeItems?: TreeItem[]
  documentId: string
  menu: DocumentMenuArgs
  canUndo: boolean
  canRedo: boolean
  undo: () => void
  redo: () => void
  notices: ReactNode
}) {
  const crumbs = React.useMemo(
    () =>
      buildBreadcrumb(treeItems, documentId).map((segment) => ({
        label: segment.name,
        path: segment.id,
        kind: segment.kind === "folder" ? ("folder" as const) : ("note" as const),
      })),
    [treeItems, documentId],
  )
  const menuGroups = useDocumentMenuGroups(menu)
  React.useEffect(() => {
    useMobileChromeStore
      .getState()
      .publish({ title, crumbs, menuGroups, canUndo, canRedo, undo, redo, notices })
  })
  React.useEffect(() => () => useMobileChromeStore.getState().reset(), [])
  return null
}
