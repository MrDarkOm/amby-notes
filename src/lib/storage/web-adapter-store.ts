import {
  isModuleEnabledInWorkspace,
  readWorkspaceModuleConfig,
} from "@/lib/modules/workspace-modules"
import { StorageOperationError } from "./operation-error"
import i18n from "@/lib/i18n"
import { FILE_PREFIX, TREE_KEY, WEB_VAULT } from "./web-tree"
import { WebMetadataStorage } from "./web-metadata"
import { withWebStorage } from "./web-storage-error"
import type { PathChange, TreeItem } from "./types"
import { joinStoragePath } from "./storage-path"
import { isValidItemName } from "./item-name"

// Items and tree of the browser adapter, kept in localStorage.

export const metadataStorage = new WebMetadataStorage()

// Keep browser persistence failures at one boundary. Individual ports never
// expose browser quota/security exceptions to workspace callers.
export function webGet(key: string): string | null {
  return withWebStorage(() => localStorage.getItem(key))
}

export function webSet(key: string, value: string): void {
  withWebStorage(() => localStorage.setItem(key, value))
}

export function webRemove(key: string): void {
  withWebStorage(() => localStorage.removeItem(key))
}

export function pathDir(path: string): string {
  const idx = path.replace(/\\/g, "/").lastIndexOf("/")
  return idx === -1 ? "" : path.slice(0, idx)
}

export function pathBase(path: string): string {
  return path.replace(/\\/g, "/").split("/").pop() ?? path
}

export function pathStem(path: string): string {
  return pathBase(path).replace(/\.[^.]+$/u, "")
}

export function joinPath(parent: string, child: string): string {
  return `${parent.replace(/\/$/u, "")}/${child}`
}

export function isBundleMainPath(path: string): boolean {
  const ext = path.split(".").pop()?.toLowerCase()
  if (ext !== "md" && ext !== "canvas" && ext !== "excalidraw") return false
  const parent = pathDir(path)
  return parent !== WEB_VAULT && pathBase(parent) === pathStem(path)
}

export function webGetTree(): TreeItem[] {
  try {
    const stored = webGet(TREE_KEY)
    return stored ? (JSON.parse(stored) as TreeItem[]) : webDefaultTree()
  } catch {
    return webDefaultTree()
  }
}

export function webSaveTree(tree: TreeItem[]) {
  webSet(TREE_KEY, JSON.stringify(tree))
}

export function webDefaultTree(): TreeItem[] {
  return [
    {
      id: "web-vault/Welcome.md",
      path: "web-vault/Welcome.md",
      name: i18n.t("defaults.welcome"),
      type: "file" as const,
      icon: "brain" as const,
    },
    {
      id: "web-vault/Notes.md",
      path: "web-vault/Notes.md",
      name: i18n.t("defaults.notes"),
      type: "file" as const,
      icon: "file" as const,
    },
  ]
}

export function webDefaultContent(path: string): string {
  if (path.endsWith("Welcome.md")) {
    return i18n.t("defaults.welcomeContent")
  }
  return ""
}

export function webFindItem(items: TreeItem[], id: string): TreeItem | null {
  for (const item of items) {
    if (item.id === id) return item
    const found = item.children ? webFindItem(item.children, id) : null
    if (found) return found
  }
  return null
}

export function webMapTreeIds(items: TreeItem[], mapper: (id: string) => string): TreeItem[] {
  return items.map((item) => ({
    ...item,
    id: mapper(item.id),
    path: mapper(item.path ?? item.id),
    children: item.children ? webMapTreeIds(item.children, mapper) : undefined,
  }))
}

export function webUpdateItem(
  items: TreeItem[],
  id: string,
  updater: (item: TreeItem) => TreeItem,
): TreeItem[] {
  return items.map((item) => {
    if (item.id === id) return updater(item)
    return {
      ...item,
      children: item.children ? webUpdateItem(item.children, id, updater) : undefined,
    }
  })
}

export function webRemoveItem(
  items: TreeItem[],
  id: string,
): { tree: TreeItem[]; item: TreeItem | null } {
  let removed: TreeItem | null = null
  const tree = items
    .filter((item) => {
      if (item.id === id) {
        removed = item
        return false
      }
      return true
    })
    .map((item) => {
      if (!item.children) return item
      const result = webRemoveItem(item.children, id)
      if (result.item) removed = result.item
      return { ...item, children: result.tree }
    })
  return { tree, item: removed }
}

export const WEB_BUNDLE_EXTENSIONS = [
  ["canvas", "canvas"],
  ["excalidraw", "sketch"],
] as const

export function webBundleMembers(path: string): TreeItem[] | undefined {
  if (!isBundleMainPath(path)) return undefined
  const dir = pathDir(path)
  const name = pathStem(path)
  return WEB_BUNDLE_EXTENSIONS.flatMap(([extension, type]) => {
    const member = joinPath(dir, `${name}.${extension}`)
    return member === path || webGet(FILE_PREFIX + member) === null
      ? []
      : [{ id: member, path: member, name, type, icon: type }]
  })
}

export function webTreeWithBundleMembers(items: TreeItem[]): TreeItem[] {
  return items.map((item) => ({
    ...item,
    bundleMembers: item.type === "folder" ? undefined : webBundleMembers(item.path),
    children: item.children ? webTreeWithBundleMembers(item.children) : undefined,
  }))
}

export function webFindBundleFolder(items: TreeItem[], path: string): TreeItem | null {
  if (path === WEB_VAULT) return null
  for (const item of items) {
    if (item.type !== "folder" && pathDir(item.path) === path && isBundleMainPath(item.path)) {
      return item
    }
    const child = item.children ? webFindBundleFolder(item.children, path) : null
    if (child) return child
  }
  return null
}

/** Outside the tree only the vault itself can hold a new item, as on the desktop. */
export function requireWebRoot(path: string): void {
  if (path !== WEB_VAULT)
    throw new StorageOperationError("notFound", i18n.t("errors.pathNotFound", { path }))
}

/** Rust refuses unknown names with the same code. */
export function requireMetadataName(allowed: boolean): void {
  if (!allowed) throw new StorageOperationError("invalidPath", "appDataNameNotAllowed")
}

export function webRequireBundleFileMutation(path: string) {
  if (isBundleMainPath(path)) requireWebSupernotes()
}

export function webCollectFileIds(item: TreeItem): string[] {
  const ids = item.type === "folder" || item.type === "database" ? [] : [item.path]
  for (const member of webBundleMembers(item.path) ?? []) ids.push(member.path)
  for (const child of item.children ?? []) ids.push(...webCollectFileIds(child))
  return ids
}

export function webMoveFileContent(oldPath: string, newPath: string) {
  if (!oldPath || !newPath || oldPath === newPath) return
  const content = webGet(FILE_PREFIX + oldPath) ?? webDefaultContent(oldPath)
  webSet(FILE_PREFIX + newPath, content)
  webRemove(FILE_PREFIX + oldPath)
}

export function webApplyPathChanges(changes: PathChange[]) {
  for (const change of changes) {
    if (change.oldPath) webMoveFileContent(change.oldPath, change.newPath)
  }
}

export function webSupernotesEnabled(): boolean {
  const raw = withWebStorage(() => metadataStorage.readVault("workspace.json"))
  const config = readWorkspaceModuleConfig(raw === null ? {} : JSON.parse(raw))
  return isModuleEnabledInWorkspace("amby.supernotes", config)
}

export function requireWebSupernotes(): void {
  if (!webSupernotesEnabled()) throw new Error("moduleDisabled")
}

export function webEnsureBundle(notePath: string): {
  notePath: string
  changes: PathChange[]
  tree: TreeItem[]
} {
  const tree = webGetTree()
  const item = webFindItem(tree, notePath)
  if (!item || (item.type !== "file" && item.type !== "canvas" && item.type !== "sketch"))
    throw new Error(i18n.t("errors.notANote", { path: notePath }))
  if (isBundleMainPath(notePath)) return { notePath, changes: [], tree }

  const ext = notePath.split(".").pop() || "md"
  const stem = pathStem(notePath)
  const newPath = joinPath(joinPath(pathDir(notePath), stem), `${stem}.${ext}`)
  const changes = [{ oldPath: notePath, newPath }]
  webApplyPathChanges(changes)
  const nextTree = webUpdateItem(tree, notePath, (current) => ({
    ...current,
    id: newPath,
    children: current.children ?? [],
  }))
  webSaveTree(nextTree)
  return { notePath: newPath, changes, tree: nextTree }
}

export function webAddChild(
  items: TreeItem[],
  parentId: string | null,
  child: TreeItem,
): TreeItem[] {
  if (!parentId) return [...items, child]
  return webUpdateItem(items, parentId, (item) => ({
    ...item,
    children: [...(item.children ?? []), child],
  }))
}

// Match the native drawing name and collision rules in bundle/layers.rs.
// A note or bundle with the same stem would own this drawing as a layer.
export function webCreateDrawing(
  kind: "canvas" | "sketch",
  parentPath: string | null,
  name: string,
) {
  const base = name.trim()
  if (!isValidItemName(base)) {
    throw new StorageOperationError("invalidPath", i18n.t("errors.pathNotFound", { path: name }))
  }
  const tree = webGetTree()
  const parent = parentPath ? webFindItem(tree, parentPath) : null
  const dir = parent?.type === "file" ? pathDir(parent.path) : (parentPath ?? WEB_VAULT)
  const container = webFindItem(tree, dir) ?? webFindBundleFolder(tree, dir)
  const siblings = container ? (container.children ?? []) : tree
  const occupied = new Set(
    siblings.map((item) => (isBundleMainPath(item.path) ? pathDir(item.path) : item.path)),
  )
  const extension = kind === "canvas" ? "canvas" : "excalidraw"
  for (let index = 1; ; index++) {
    const stem = index === 1 ? base : `${base}_${index}`
    const prefix = joinStoragePath(dir, stem)
    const path = `${prefix}.${extension}`
    if (
      webGet(FILE_PREFIX + path) !== null ||
      occupied.has(path) ||
      occupied.has(prefix) ||
      occupied.has(`${prefix}.md`)
    )
      continue
    webSet(FILE_PREFIX + path, "{}\n")
    webSaveTree(
      webAddChild(tree, container?.id ?? null, {
        id: `${kind}:${path}`,
        path,
        name: stem,
        type: kind,
        icon: kind,
      }),
    )
    return path
  }
}
