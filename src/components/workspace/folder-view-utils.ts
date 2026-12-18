import type { TreeItem } from "./sidebar-tree"

export interface FolderCounts {
  notes: number
  folders: number
}

const folderCountsCache = new WeakMap<TreeItem, FolderCounts>()

export function countFolderContents(folder: TreeItem): FolderCounts {
  const cached = folderCountsCache.get(folder)
  if (cached) return cached
  let notes = 0
  let folders = 0
  const children = folder.children
  if (children) {
    for (let i = 0; i < children.length; i++) {
      const item = children[i]
      if (item.type === "folder") folders += 1
      else if (item.type === "file") notes += 1
      if (item.children?.length) {
        const nested = countFolderContents(item)
        folders += nested.folders
        notes += nested.notes
      }
    }
  }
  const counts: FolderCounts = { notes, folders }
  folderCountsCache.set(folder, counts)
  return counts
}
