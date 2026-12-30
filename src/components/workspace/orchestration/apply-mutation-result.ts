import type * as React from "react"
import { moduleHost } from "@/lib/modules/host"
import { remapRecoveryDraft } from "@/lib/recovery-drafts"
import type { FsMutationResult } from "@/lib/storage"
import { remapLayerAutosave } from "../autosave/remap-layer-autosave"
import { recordLocalTreeMutation } from "../watcher-tree-reconciliation"
import { applyTreePatch, filterDeletedTabs, planMutation } from "../workspace-mutations"
import { useDocStore } from "../use-doc-store"
import { useTabsStore } from "../use-tabs-store"
import { useViewStateStore } from "../use-view-state-store"
import type { TreeItem } from "../sidebar-tree"
import type { useVaultData } from "../use-vault-data"
import type { useCanvasWorkspace } from "./use-canvas-workspace"
import type { useSketchWorkspace } from "./use-sketch-workspace"

type LayerWorkspace = ReturnType<typeof useCanvasWorkspace>

interface MutationTargets {
  vault: string | null
  recoveryScope: { vault: string | null; generation: number | null }
  activeTabKey: string
  patchTree: ReturnType<typeof useVaultData>["patchTree"]
  setTreeItems: React.Dispatch<React.SetStateAction<TreeItem[]>>
  canvas: Pick<
    LayerWorkspace,
    "autosave" | "autosaveKey" | "discardDeleted" | "fileRevisions" | "setOpenCanvases"
  >
  sketch: Pick<
    ReturnType<typeof useSketchWorkspace>,
    "autosave" | "autosaveKey" | "discardDeleted" | "fileRevisions" | "setOpenSketches"
  >
}

/**
 * Apply a mutation to the stores and the tree. `true` when the tree was brought up to date by
 * the patch the backend built from the disk; `false` when it only got the optimistic
 * approximation, and the caller should ask the backend to refresh the touched paths.
 */
export function applyMutationToWorkspace(
  { vault, recoveryScope, activeTabKey, patchTree, setTreeItems, canvas, sketch }: MutationTargets,
  result: FsMutationResult,
): boolean {
  const {
    autosave: canvasAutosave,
    autosaveKey: canvasAutosaveKey,
    discardDeleted: discardDeletedCanvases,
    fileRevisions: canvasRevisions,
    setOpenCanvases,
  } = canvas
  const {
    autosave: sketchAutosave,
    autosaveKey: sketchAutosaveKey,
    discardDeleted: discardDeletedSketches,
    fileRevisions: sketchRevisions,
    setOpenSketches,
  } = sketch
  const { applyMutation } = useDocStore.getState()
  const { applyMutation: applyViewMutation } = useViewStateStore.getState()
  const { setTabs, setActiveTabKey } = useTabsStore.getState()
  recordLocalTreeMutation(result)
  const { deletedIds, remapFn, hasChanges } = planMutation(result)
  const patched = result.treePatch
    ? patchTree(result.treePatch, [
        ...result.pathChanges.map((change) => change.oldPath).filter(Boolean),
        ...result.deletedPaths,
      ])
    : false
  if (!patched) setTreeItems((prev) => applyTreePatch(prev, result))
  if (!hasChanges) return patched
  if (vault) moduleHost.workspaceEvents.emitPathsMoved(vault, result.pathChanges)

  const deleted = new Set(deletedIds)
  // Snapshot paths before applyMutation remaps them in place so recovery drafts follow moved notes.
  const openDocs = useDocStore.getState().openDocs
  // Fan out to each store with the same deletedIds.
  applyMutation(deletedIds, remapFn) // doc store: remaps content paths + drops deleted
  applyViewMutation(deletedIds, remapFn)

  for (const [id, doc] of Object.entries(openDocs)) {
    if (!deleted.has(id)) {
      const nextPath = remapFn(doc.path)
      if (nextPath !== doc.path) {
        void remapRecoveryDraft(id, id, "markdown", nextPath, recoveryScope)
        void remapRecoveryDraft(doc.path, nextPath, "markdown", nextPath, recoveryScope)
      }
    }
  }

  // Deleted by Amby: no later save of the closing editor may reach the missing file.
  discardDeletedCanvases(result.deletedPaths)
  setOpenCanvases((previous) => {
    const next: Record<string, string> = {}
    for (const [path, json] of Object.entries(previous)) {
      const nextPath = remapFn(path)
      if (nextPath !== path) {
        remapLayerAutosave(
          canvasAutosave,
          canvasRevisions,
          canvasAutosaveKey(path),
          canvasAutosaveKey(nextPath),
        )
        void remapRecoveryDraft(path, nextPath, "canvas", nextPath, recoveryScope)
      }
      next[nextPath] = json
    }
    return next
  })

  discardDeletedSketches(result.deletedPaths)
  setOpenSketches((previous) => {
    const next: Record<string, string> = {}
    for (const [path, json] of Object.entries(previous)) {
      const nextPath = remapFn(path)
      if (nextPath !== path) {
        remapLayerAutosave(
          sketchAutosave,
          sketchRevisions,
          sketchAutosaveKey(path),
          sketchAutosaveKey(nextPath),
        )
        void remapRecoveryDraft(path, nextPath, "sketch", nextPath, recoveryScope)
      }
      next[nextPath] = json
    }
    return next
  })

  setTabs((prev) => {
    const next = filterDeletedTabs(prev, deletedIds, openDocs, remapFn)
    if (next.length !== prev.length && activeTabKey) {
      const stillExists = next.find((tab) => tab.key === activeTabKey)
      if (!stillExists) setActiveTabKey(next[next.length - 1]?.key ?? "")
    }
    return next
  })
  return patched
}
