import * as React from "react"
import type { DocumentViewMode } from "../document-editor"
import { useViewStateStore, type EditorLayer, isLayerLocked } from "../use-view-state-store"

/** View mode and lock of a page: the read mode and the lock move together. */
export function useViewLock({
  currentDoc,
  currentPageLayer,
  lockedFileIds,
}: {
  currentDoc: { id: string } | null | undefined
  currentPageLayer: EditorLayer
  lockedFileIds: ReadonlySet<string>
}) {
  const { setViewMode, toggleLock } = useViewStateStore.getState()

  const handleViewModeChange = (mode: DocumentViewMode) => {
    if (!currentDoc) return
    const activeLayer = currentPageLayer
    const key = `${currentDoc.id}:${activeLayer}`
    setViewMode(key, mode)
    if (activeLayer === "editor") setViewMode(currentDoc.id, mode)
    if (mode === "read") {
      if (!lockedFileIds.has(key)) toggleLock(key)
      if (activeLayer === "editor" && !lockedFileIds.has(currentDoc.id)) toggleLock(currentDoc.id)
    } else {
      if (lockedFileIds.has(key)) toggleLock(key)
      if (activeLayer === "editor" && lockedFileIds.has(currentDoc.id)) toggleLock(currentDoc.id)
    }
  }

  const handleToggleLayerLock = React.useCallback((docId: string, layer: EditorLayer) => {
    const key = `${docId}:${layer}`
    const isCurrentlyLocked = isLayerLocked(
      useViewStateStore.getState().lockedFileIds,
      useViewStateStore.getState().viewModes,
      docId,
      layer,
    )
    const { toggleLock, setViewMode } = useViewStateStore.getState()
    const currentLocked = useViewStateStore.getState().lockedFileIds
    if (isCurrentlyLocked) {
      if (currentLocked.has(key)) toggleLock(key)
      if (currentLocked.has(docId)) toggleLock(docId)
      setViewMode(key, "live")
      if (layer === "editor") setViewMode(docId, "live")
    } else {
      if (!currentLocked.has(key)) toggleLock(key)
      if (layer === "editor" && !currentLocked.has(docId)) toggleLock(docId)
      setViewMode(key, "read")
      if (layer === "editor") setViewMode(docId, "read")
    }
  }, [])

  const handleToggleLock = React.useCallback(() => {
    if (!currentDoc) return
    const activeLayer = currentPageLayer
    handleToggleLayerLock(currentDoc.id, activeLayer)
  }, [currentDoc, currentPageLayer, handleToggleLayerLock])

  return { handleViewModeChange, handleToggleLayerLock, handleToggleLock }
}
