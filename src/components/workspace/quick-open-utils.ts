import { insertRanked } from "./ranked-results"
import type { TreeItem } from "./sidebar-tree"

/** Keep cmdk item values unique while preserving name and path search terms. */
export function quickOpenRelativePath(file: TreeItem, vault?: string | null): string {
  const path = (file.path ?? file.name).replace(/\\/g, "/")
  const root = vault?.replace(/\\/g, "/").replace(/\/+$/, "")
  if (root && (path === root || path.startsWith(`${root}/`))) return path.slice(root.length + 1)
  return path
}

export function quickOpenItemValue(file: TreeItem, vault?: string | null): string {
  return [file.name, quickOpenRelativePath(file, vault), file.path ?? "", file.id].join(" ")
}

interface SearchKey {
  name: string
  path: string
}

// Both pickers memoize their filtered list for one tree revision and scope.
const keysByList = new WeakMap<TreeItem[], { vault?: string | null; keys: SearchKey[] }>()

function searchKeys(files: TreeItem[], vault?: string | null): SearchKey[] {
  const cached = keysByList.get(files)
  if (cached && cached.vault === vault) return cached.keys
  const keys = files.map((file) => ({
    name: file.name.toLocaleLowerCase(),
    path: quickOpenRelativePath(file, vault).toLocaleLowerCase(),
  }))
  keysByList.set(files, { vault, keys })
  return keys
}

interface Match {
  file: TreeItem
  score: number
}

const compareScore = (a: Match, b: Match) => a.score - b.score

export function rankQuickOpenFiles(
  files: TreeItem[],
  query: string,
  vault?: string | null,
  limit = 100,
): TreeItem[] {
  const normalized = query.trim().toLocaleLowerCase()
  if (!normalized) return files.slice(0, limit)
  const keys = searchKeys(files, vault)
  const best: Match[] = []
  for (let index = 0; index < keys.length; index++) {
    const { name, path } = keys[index]
    const nameIndex = name.indexOf(normalized)
    const pathIndex = path.indexOf(normalized)
    if (nameIndex === -1 && pathIndex === -1) continue
    const score =
      (nameIndex === 0 ? 0 : nameIndex >= 0 ? 10 + nameIndex : 100) +
      (pathIndex >= 0 ? pathIndex : 100) +
      index / 1_000_000
    insertRanked(best, { file: files[index], score }, limit, compareScore)
  }
  return best.map((entry) => entry.file)
}
