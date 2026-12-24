import * as React from "react"
import { useDatabaseStore } from "../database/database-store"
import { useDocStore } from "../use-doc-store"
import type { Tab } from "../use-tabs-store"
import type { TreeItem } from "../sidebar-tree"
import type { useActiveDocument } from "./use-active-document"
import type { visibleDocumentLayer } from "../layer-documents"

/**
 * What the side panels describe: the active document, or the row opened as a peek over a
 * database.
 */
export function useInspectedDocument({
  activeTab,
  currentDoc,
  currentPageLayer,
  treeItemById,
  iconOverrides,
  selectedId,
  currentFileIcon,
}: {
  activeTab: Tab | null
  currentDoc: ReturnType<typeof useActiveDocument>["currentDoc"]
  currentPageLayer: ReturnType<typeof visibleDocumentLayer>
  treeItemById: ReadonlyMap<string, TreeItem>
  iconOverrides: Readonly<Record<string, string>>
  selectedId: string
  currentFileIcon: string | undefined
}) {
  const activePeekNoteId = useDatabaseStore((state) => state.activePeekNoteId)
  const peekDocLoaded = useDocStore((state) =>
    activePeekNoteId ? Boolean(state.openDocs[activePeekNoteId]) : false,
  )
  const isInspectingPeek = Boolean(
    activePeekNoteId && peekDocLoaded && currentPageLayer === "database",
  )
  const inspectedDoc = React.useMemo(() => {
    if (isInspectingPeek && activePeekNoteId) {
      return useDocStore.getState().openDocs[activePeekNoteId] ?? currentDoc
    }
    return currentDoc
  }, [activePeekNoteId, currentDoc, isInspectingPeek])
  const inspectedTab = React.useMemo(() => {
    if (isInspectingPeek && inspectedDoc) {
      return {
        key: `peek:${inspectedDoc.id}`,
        kind: "document" as const,
        fileId: inspectedDoc.id,
        title: inspectedDoc.title,
        history: [inspectedDoc.id],
        historyIndex: 0,
      }
    }
    return activeTab
  }, [activeTab, inspectedDoc, isInspectingPeek])
  const inspectedSelectedId =
    isInspectingPeek && inspectedDoc
      ? (treeItemById.get(inspectedDoc.id)?.id ?? inspectedDoc.id)
      : selectedId
  const inspectedFileIcon =
    isInspectingPeek && inspectedDoc
      ? (treeItemById.get(inspectedDoc.id)?.icon ?? iconOverrides[inspectedDoc.id])
      : currentFileIcon

  return { isInspectingPeek, inspectedDoc, inspectedTab, inspectedSelectedId, inspectedFileIcon }
}
