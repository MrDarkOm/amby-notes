import type { TreeItem } from "./sidebar-tree"

function walkTree(
  items: TreeItem[],
  parentPath: string,
  result: Array<{ item: TreeItem; path: string }>,
): void {
  for (let i = 0; i < items.length; i++) {
    const item = items[i]
    result.push({ item, path: parentPath })
    if (item.children?.length) {
      const displayPath = parentPath ? `${parentPath} › ${item.name}` : item.name
      walkTree(item.children, displayPath, result)
    }
  }
}

export function flattenTree(
  items: TreeItem[],
  parentPath = "",
): Array<{ item: TreeItem; path: string }> {
  const result: Array<{ item: TreeItem; path: string }> = []
  walkTree(items, parentPath, result)
  return result
}
