// Pure tree/path utilities extracted from workspace.tsx so they can be
// unit-tested without React or Tauri imports.

import i18n from "@/lib/i18n"
import { isSketchPath } from "@/lib/sketch-format"
import type { NoteLayers } from "@/lib/storage"
import type { TreeItem } from "./sidebar-tree"

// ── Path helpers ──────────────────────────────────────────────────────────────

export function wsPathDir(path: string): string {
  const idx = path.replace(/\\/g, "/").lastIndexOf("/")
  return idx === -1 ? "" : path.slice(0, idx)
}

export function wsPathBase(path: string): string {
  return path.replace(/\\/g, "/").split("/").pop() ?? path
}

export function wsPathStem(path: string): string {
  return wsPathBase(path).replace(/\.[^.]+$/u, "")
}

function normalizeComparablePath(path: string): string {
  return path.replace(/\\/gu, "/").replace(/\/+$/u, "")
}

function comparableName(name: string): string {
  return name.trim().toLocaleLowerCase()
}

/**
 * Pick the first free note name in a filesystem directory.
 *
 * Notes and bundle folders share the same namespace on disk, so both are
 * considered occupied. Canvas files are intentionally ignored: a note and a
 * canvas with the same stem are valid separate items.
 */
export function nextAvailableNoteName(
  items: TreeItem[],
  parentPath: string,
  baseName: string,
  reservedNames: ReadonlySet<string> = new Set(),
): string {
  const normalizedParent = normalizeComparablePath(parentPath)
  const occupied = new Set<string>([...reservedNames].map(comparableName))

  function visit(nodes: TreeItem[]) {
    for (const item of nodes) {
      const itemPath = normalizeComparablePath(item.path)
      const itemDirectory = normalizeComparablePath(wsPathDir(item.path))
      if (item.type !== "canvas" && itemDirectory === normalizedParent) {
        occupied.add(
          comparableName(
            item.type === "folder" || item.type === "database"
              ? wsPathBase(item.path)
              : wsPathStem(item.path),
          ),
        )
      }
      // A bundle's main note is rendered as one tree item, but its containing
      // directory also occupies a sibling name in the parent directory.
      if (item.type === "file" && isSuperNoteItem({ path: itemPath, type: item.type })) {
        const bundleParent = normalizeComparablePath(wsPathDir(itemDirectory))
        if (bundleParent === normalizedParent)
          occupied.add(comparableName(wsPathBase(itemDirectory)))
      }
      if (item.children) visit(item.children)
    }
  }
  visit(items)

  const trimmedBase = baseName.trim()
  if (!trimmedBase) return baseName
  let candidate = trimmedBase
  let suffix = 1
  while (occupied.has(comparableName(candidate))) candidate = `${trimmedBase} ${suffix++}`
  return candidate
}

/** A supernote is the main Markdown file inside its same-named bundle folder. */
export function isSuperNoteItem(item: Pick<TreeItem, "path" | "type">): boolean {
  if (item.type !== "file") return false
  const parent = wsPathDir(item.path).replace(/[\\/]+$/u, "")
  return wsPathBase(parent) === wsPathStem(item.path)
}

/** A supercanvas is the main Canvas file inside its same-named bundle folder. */
export function isSuperCanvasItem(item: Pick<TreeItem, "path" | "type">): boolean {
  if (item.type !== "canvas") return false
  const parent = wsPathDir(item.path).replace(/[\\/]+$/u, "")
  return wsPathBase(parent) === wsPathStem(item.path)
}

/** A supersketch is the main Sketch file inside its same-named bundle folder. */
export function isSuperSketchItem(item: Pick<TreeItem, "path" | "type">): boolean {
  if (item.type !== "sketch") return false
  const parent = wsPathDir(item.path).replace(/[\\/]+$/u, "")
  return wsPathBase(parent) === wsPathStem(item.path)
}

/** Resolve physical layers even when a primary-layer preference changed the displayed row type. */
export function treeItemLayers(item: TreeItem, cached?: NoteLayers): NoteLayers {
  const path = item.path.toLowerCase()
  const sketch = isSketchPath(path)
  const note = !sketch && path.endsWith(".md")
  const canvas = path.endsWith(".canvas")
  const members = item.bundleMembers ?? []
  const fallback = item.bundleMembers ? undefined : cached
  return {
    note: note || Boolean(fallback?.note) || members.some((member) => member.type === "file"),
    canvas:
      canvas || Boolean(fallback?.canvas) || members.some((member) => member.type === "canvas"),
    sketch:
      sketch || Boolean(fallback?.sketch) || members.some((member) => member.type === "sketch"),
    database:
      (!note && !canvas && !sketch && (item.type === "database" || !!item.bundleMembers)) ||
      Boolean(fallback?.database) ||
      members.some((member) => member.type === "database"),
  }
}

function isContainerPath(path: string): boolean {
  return !/\.[a-zA-Z0-9]+$/u.test(path.replace(/\\/g, "/"))
}

/** Path of a document's markdown note layer sidecar file (<dir>/<stem>.md). */
export function noteLayerPath(documentPath: string): string {
  if (documentPath.endsWith(".md")) return documentPath
  if (isContainerPath(documentPath)) {
    const stem = wsPathBase(documentPath)
    return `${documentPath}/${stem}.md`
  }
  const dir = wsPathDir(documentPath)
  const stem = wsPathStem(documentPath)
  return dir ? `${dir}/${stem}.md` : `${stem}.md`
}

/** Path of a note's canvas layer sidecar file (<dir>/<stem>.canvas). */
export function canvasLayerPath(notePath: string): string {
  if (notePath.endsWith(".canvas")) return notePath
  if (isContainerPath(notePath)) {
    const stem = wsPathBase(notePath)
    return `${notePath}/${stem}.canvas`
  }
  const dir = wsPathDir(notePath)
  const stem = wsPathStem(notePath)
  return dir ? `${dir}/${stem}.canvas` : `${stem}.canvas`
}

/** Path of a note's sketch layer sidecar file (<dir>/<stem>.excalidraw). */
export function sketchLayerPath(notePath: string): string {
  if (isSketchPath(notePath)) return notePath
  if (isContainerPath(notePath)) {
    const stem = wsPathBase(notePath)
    return `${notePath}/${stem}.excalidraw`
  }
  const dir = wsPathDir(notePath)
  const stem = wsPathStem(notePath)
  return dir ? `${dir}/${stem}.excalidraw` : `${stem}.excalidraw`
}

// ── Tree traversal helpers ────────────────────────────────────────────────────

/** Collect all file-type items from a recursive tree (depth-first). */
export function flattenFileItems(items: TreeItem[]): TreeItem[] {
  const files: TreeItem[] = []
  function walk(list: TreeItem[]) {
    for (const item of list) {
      if (item.type === "file") files.push(item)
      if (item.children) walk(item.children)
    }
  }
  walk(items)
  return files
}

/** Collect all item ids from a recursive tree into a Set. */
export function flattenTree(items: TreeItem[]): Set<string> {
  const ids = new Set<string>()
  function walk(list: TreeItem[]) {
    for (const item of list) {
      ids.add(item.id)
      if (item.children) walk(item.children)
    }
  }
  walk(items)
  return ids
}

/** Find a TreeItem by id (depth-first). Returns null if not found. */
export function findTreeItem(items: TreeItem[], id: string): TreeItem | null {
  for (const item of items) {
    if (
      item.id === id ||
      item.path === id ||
      (id.startsWith("database:") &&
        (item.path === id.slice("database:".length) || item.id === id.slice("database:".length)))
    ) {
      return item
    }
    if (item.children) {
      const found = findTreeItem(item.children, id)
      if (found) return found
    }
  }
  return null
}

/**
 * Return a new tree with one item replaced by the result of `updater`.
 * Does not mutate the original array.
 */
export function updateInTree(
  items: TreeItem[],
  id: string,
  updater: (item: TreeItem) => TreeItem,
): TreeItem[] {
  return items.map((item) => {
    if (item.id === id) return updater(item)
    if (item.children) return { ...item, children: updateInTree(item.children, id, updater) }
    return item
  })
}

/**
 * Find the configured primary layer for a tree item across its ID, path, and layer aliases.
 */
export function getPrimaryLayerForItem(
  item: TreeItem,
  primaryLayers?: Record<string, string>,
): string | undefined {
  if (!primaryLayers) return undefined

  const strippedId = item.id.replace(/^(database|canvas|sketch):/u, "")
  const strippedPath = item.path ? item.path.replace(/^(database|canvas|sketch):/u, "") : undefined

  const candidates: Array<string | undefined> = [
    item.id,
    item.path,
    strippedId,
    strippedPath,
    item.path ? item.path.replace(/\.[^.]+$/u, "") : undefined,
    strippedPath ? strippedPath.replace(/\.[^.]+$/u, "") : undefined,
    item.id.replace(/\.[^.]+$/u, ""),
    strippedId.replace(/\.[^.]+$/u, ""),
    `database:${item.id}`,
    `database:${strippedId}`,
    item.path ? `database:${item.path}` : undefined,
    strippedPath ? `database:${strippedPath}` : undefined,
    `canvas:${item.id}`,
    `canvas:${strippedId}`,
    item.path ? `canvas:${item.path}` : undefined,
    `sketch:${item.id}`,
    `sketch:${strippedId}`,
    item.path ? `sketch:${item.path}` : undefined,
  ]

  if (item.path) {
    candidates.push(noteLayerPath(item.path))
    candidates.push(canvasLayerPath(item.path))
    candidates.push(sketchLayerPath(item.path))
    const parentDir = wsPathDir(item.path)
    if (parentDir && wsPathBase(parentDir) === wsPathStem(item.path)) {
      candidates.push(parentDir)
      candidates.push(`database:${parentDir}`)
    }
  }

  for (const candidate of candidates) {
    if (candidate && primaryLayers[candidate]) {
      return primaryLayers[candidate]
    }
  }
  return undefined
}

function withoutPrefixes(value: string): string {
  const bare = value.replace(/^(?:(?:database|canvas|sketch):)+/u, "")
  return bare.includes("\\") ? bare.replace(/\\/gu, "/") : bare
}

function withoutExtension(value: string): string {
  const dot = value.lastIndexOf(".")
  return dot >= 0 && dot < value.length - 1 ? value.slice(0, dot) : value
}

/**
 * What the stored preferences can name, so that the many items no preference names are passed over
 * without building their candidates. It may let through more than `getPrimaryLayerForItem` matches,
 * never less. `null` when there is no preference at all.
 */
function primaryLayerNames(primaryLayers: Record<string, string>): ReadonlySet<string> | null {
  const names = new Set<string>()
  for (const [key, layer] of Object.entries(primaryLayers)) {
    if (!layer) continue
    const name = withoutPrefixes(key)
    names.add(name)
    if (!/\.(?:md|canvas|excalidraw)$/u.test(name)) continue
    // A layer file names its document: `dir/stem.md` any `dir/stem.*`, and `dir/x/x.md` also `dir/x`.
    const stem = withoutExtension(name)
    names.add(stem)
    const slash = stem.lastIndexOf("/")
    const parent = stem.slice(0, Math.max(slash, 0))
    const base = stem.slice(slash + 1)
    if (parent === base || parent.endsWith(`/${base}`)) names.add(parent)
  }
  return names.size > 0 ? names : null
}

function mayHavePrimaryLayer(item: TreeItem, names: ReadonlySet<string>): boolean {
  const { id, path } = item
  const named = (value: string) => names.has(withoutPrefixes(value))
  if (named(id) || named(withoutExtension(id))) return true
  return Boolean(path) && (named(path) || named(withoutExtension(path)) || named(wsPathDir(path)))
}

/**
 * Return a new tree with icon overrides and primary layer types/icons applied at every level.
 * If an id has an entry in `overrides`, its icon is replaced.
 * If an item matches an entry in `primaryLayers`, its type and icon reflect that primary layer.
 */
export function applyIconOverrides(
  items: TreeItem[],
  overrides: Record<string, string>,
  primaryLayers?: Record<string, string>,
): TreeItem[] {
  const names = primaryLayers ? primaryLayerNames(primaryLayers) : null
  if (!names && Object.keys(overrides).length === 0) return items
  return applyToTree(items, overrides, primaryLayers, names)
}

function applyToTree(
  items: TreeItem[],
  overrides: Record<string, string>,
  primaryLayers: Record<string, string> | undefined,
  names: ReadonlySet<string> | null,
): TreeItem[] {
  let changed = false
  const next = items.map((item) => {
    let nextItem = item
    if (names && item.type !== "folder" && mayHavePrimaryLayer(item, names)) {
      const primary = getPrimaryLayerForItem(item, primaryLayers)
      if (primary) {
        const hasChildren = Boolean(item.children && item.children.length > 0)
        const isContainer =
          hasChildren ||
          Boolean(item.icon?.startsWith("super")) ||
          isSuperNoteItem({ path: item.path, type: "file" }) ||
          isSuperCanvasItem({ path: item.path, type: "canvas" }) ||
          isSuperSketchItem({ path: item.path, type: "sketch" })

        let resolvedType = item.type
        let resolvedIcon = item.icon
        if (primary === "editor") {
          resolvedType = "file"
          resolvedIcon = isContainer ? "supernote" : "file"
        } else if (primary === "database") {
          resolvedType = "database"
          resolvedIcon = isContainer ? "superdatabase" : "database"
        } else if (primary === "canvas") {
          resolvedType = "canvas"
          resolvedIcon = isContainer ? "supercanvas" : "canvas"
        } else if (primary === "sketch") {
          resolvedType = "sketch"
          resolvedIcon = isContainer ? "supersketch" : "sketch"
        }

        if (resolvedType !== item.type || (resolvedIcon !== item.icon && !overrides[item.id])) {
          changed = true
          nextItem = { ...nextItem, type: resolvedType, icon: resolvedIcon }
        }
      }
    }
    const icon = overrides[nextItem.id] ?? nextItem.icon
    const children = nextItem.children
      ? applyToTree(nextItem.children, overrides, primaryLayers, names)
      : undefined
    if (icon === nextItem.icon && children === nextItem.children && nextItem === item) return item
    changed = true
    return { ...nextItem, icon, children }
  })
  return changed ? next : items
}

// ── Misc helpers ──────────────────────────────────────────────────────────────

/** Format a Unix-timestamp (seconds) as a human-readable relative string. */
export function formatModified(ts?: number): string {
  const t = i18n.t.bind(i18n)
  if (!ts) return t("time.justNow")
  const date = new Date(ts * 1000)
  const diffMs = Date.now() - date.getTime()
  const diffMins = Math.floor(diffMs / 60000)
  if (diffMins < 1) return t("time.justNow")
  if (diffMins < 60) return t("time.minsAgo", { n: diffMins })
  const diffHours = Math.floor(diffMins / 60)
  if (diffHours < 24) return t("time.hoursAgo", { n: diffHours })
  const diffDays = Math.floor(diffHours / 24)
  if (diffDays === 1) return t("time.yesterday")
  return t("time.daysAgo", { n: diffDays })
}

/** Generate a unique tab key (not crypto-grade; just needs to be collision-free). */
export function newTabKey(): string {
  return `tab-${Date.now()}-${Math.random().toString(36).slice(2)}`
}

/** Convert an absolute or full path into a relative vault path. */
export function toRelativeVaultPath(path: string, vault?: string | null): string {
  if (!path) return ""
  const normPath = path.replace(/\\/g, "/")
  const normVault = vault?.replace(/\\/g, "/").replace(/\/+$/, "")
  if (normVault && (normPath === normVault || normPath.startsWith(`${normVault}/`))) {
    return normPath.slice(normVault.length + 1)
  }
  return normPath
}
