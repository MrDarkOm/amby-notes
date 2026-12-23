import * as React from "react"
import type { TreeItem } from "../sidebar-tree"
import { flattenTree, relativeToVault } from "./document-breadcrumbs-utils"

export type FilePickerMode = "move" | "merge"

/**
 * What the open picker of a note offers. While it is closed the vault is not walked: every note
 * that opens would pay for it. A picker that is closing keeps the list it showed.
 */
export function useFilePickerItems({
  mode,
  query,
  treeItems,
  documentId,
  vault,
}: {
  mode: FilePickerMode | null
  query: string
  treeItems: TreeItem[] | undefined
  documentId: string | undefined
  vault: string | undefined
}): TreeItem[] {
  const shownRef = React.useRef<TreeItem[]>([])
  const wanted = query.trim().toLocaleLowerCase()
  const open = mode !== null
  const flat = React.useMemo(() => (open ? flattenTree(treeItems ?? []) : []), [open, treeItems])
  const items = React.useMemo(() => {
    if (mode === null) return null
    return flat.filter((item) => {
      const offered =
        mode === "move" ? item.type === "folder" : item.type === "file" && item.id !== documentId
      if (!offered || !wanted) return offered
      const relativePath = vault ? relativeToVault(item.path, vault) : item.path
      return [item.name, relativePath].some((value) => value.toLocaleLowerCase().includes(wanted))
    })
  }, [documentId, flat, mode, vault, wanted])
  React.useEffect(() => {
    if (items) shownRef.current = items
  }, [items])
  return items ?? shownRef.current
}
