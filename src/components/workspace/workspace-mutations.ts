// Pure transformation helpers extracted from workspace.tsx so they can be
// unit-tested without React or Tauri imports.
//
// These sit between the raw FsMutationResult / SessionFile shapes and the
// zustand stores — they compute *what* to change; the component applies it.

import { compareNames } from "@/lib/sort-names"
import type { FsMutationResult, PathChange } from "@/lib/storage"
import type { SessionFile } from "./app-config"
import type { TreeItem } from "./sidebar-tree"
import { sanitizeViewPositions, type ViewPosition } from "./editor/view-position"
import type { Tab } from "./use-tabs-store"
import { flattenTree as collectTreeIds } from "./workspace-tree-utils"

// ── Filesystem mutation planning ────────────────────────────────────────────

/**
 * Remap a single stored path through the pathChanges list.
 * Returns the new path if a matching change exists, otherwise the original.
 */
export function remapPath(path: string, changes: PathChange[]): string {
  const normPath = path.replace(/\\/g, "/")
  const exact = changes.find((c) => c.oldPath && c.oldPath.replace(/\\/g, "/") === normPath)
  if (exact?.newPath) return exact.newPath.replace(/\\/g, "/")
  for (const change of changes) {
    if (!change.oldPath || !change.newPath) continue
    const normOld = change.oldPath.replace(/\\/g, "/").replace(/\/+$/, "")
    const normNew = change.newPath.replace(/\\/g, "/").replace(/\/+$/, "")
    if (normOld && normPath.startsWith(`${normOld}/`)) {
      const tail = normPath.slice(normOld.length)
      return `${normNew}${tail}`
    }
  }
  return path
}

/**
 * Derive the deleted-id set and a pure remap function from a FsMutationResult.
 *
 * Callers use these two values to update each store independently:
 *   const { deletedIds, remapFn, hasChanges } = planMutation(result)
 *   if (hasChanges) {
 *     docStore.applyMutation(deletedIds, remapFn)
 *     viewStore.applyMutation(deletedIds, remapFn)
 *     setTabs(filterDeletedTabs(tabs, deletedIds))
 *   }
 */
export function planMutation(result: FsMutationResult): {
  deletedIds: string[]
  remapFn: (path: string) => string
  hasChanges: boolean
} {
  // Only remap entries where both old and new path are non-empty strings.
  const changes = result.pathChanges.filter((c) => c.oldPath && c.newPath)
  // Keep both forms: indexed notes return stable ids while unindexed files
  // (for example canvases) may only be represented by their deleted path.
  const deleted = new Set([...(result.deletedIds ?? []), ...result.deletedPaths])

  return {
    deletedIds: [...deleted],
    remapFn: (path: string) => {
      if (path.startsWith("folder:")) return `folder:${remapPath(path.slice(7), changes)}`
      return remapPath(path, changes)
    },
    hasChanges: changes.length > 0 || deleted.size > 0,
  }
}

export function isPathInside(path: string, root: string): boolean {
  const normPath = path.replace(/\\/g, "/").replace(/\/+$/, "")
  const normRoot = root.replace(/\\/g, "/").replace(/\/+$/, "")
  return normPath === normRoot || normPath.startsWith(`${normRoot}/`)
}

export function isTargetDeleted(idOrPath: string, deleted: Iterable<string>): boolean {
  const deletedSet = deleted instanceof Set ? deleted : new Set(deleted)
  if (deletedSet.has(idOrPath)) return true
  const normPath = idOrPath.replace(/\\/g, "/").replace(/\/+$/, "")
  const cleanId = normPath.replace(/^(database|folder|canvas|sketch):/u, "")
  for (const del of deletedSet) {
    if (!del) continue
    const normDel = del.replace(/\\/g, "/").replace(/\/+$/, "")
    if (!normDel) continue
    if (normPath === normDel || normPath.startsWith(`${normDel}/`)) return true
    if (cleanId && (cleanId === normDel || cleanId.startsWith(`${normDel}/`))) return true
  }
  return false
}

export function filterDeletedTabs(
  tabs: Tab[],
  deleted: Iterable<string>,
  openDocs?: Record<string, { path: string }>,
  remapFn?: (path: string) => string,
): Tab[] {
  const deletedSet = deleted instanceof Set ? deleted : new Set(deleted)
  return tabs
    .filter((tab) => {
      if (isTargetDeleted(tab.fileId, deletedSet)) return false
      const doc = openDocs?.[tab.fileId]
      if (doc && isTargetDeleted(doc.path, deletedSet)) return false
      return true
    })
    .map((tab) => {
      const remappedFileId = remapFn?.(tab.fileId) ?? tab.fileId
      const remappedHistory = tab.history
        .filter((item) => !isTargetDeleted(item, deletedSet))
        .map((item) => remapFn?.(item) ?? item)
      return {
        ...tab,
        fileId: remappedFileId,
        history: remappedHistory.length > 0 ? remappedHistory : [remappedFileId],
      }
    })
}

// ── Session-restore remap ───────────────────────────────────────────────────

export function collectRestorableTabFileIds(
  tree: TreeItem[],
  projectedTree: TreeItem[],
): Set<string> {
  const ids = collectTreeIds(projectedTree)
  for (const id of collectTreeIds(tree)) ids.add(id)
  return ids
}

export function hasRestorableTabFile(
  fileId: string,
  allIds: ReadonlySet<string>,
  kind?: Tab["kind"],
): boolean {
  if (allIds.has(fileId)) return true
  // Canvas and sketch tabs carry paths. Database tabs can use a legacy prefix.
  if (kind === "canvas" || kind === "sketch" || kind === "database") {
    const prefix = `${kind}:`
    return allIds.has(
      fileId.startsWith(prefix) ? fileId.slice(prefix.length) : `${prefix}${fileId}`,
    )
  }
  return false
}

/**
 * The note ids for the old path ids of a saved session: `.md` path -> id, taken from the raw tree.
 * The tree is walked once, and only when the session names a note by its path.
 */
export function sessionPathIds(session: SessionFile, tree: TreeItem[]): Record<string, string> {
  // Every value that `applySessionRemap` remaps.
  const stored = [
    ...session.locked,
    ...(session.closedTreeIds ?? []),
    ...[
      session.viewModes,
      session.primaryLayers,
      session.nestedNotesPlacements,
      session.contentWidths,
      session.databaseTitleLabels,
      session.viewPositions,
    ].flatMap((record) => Object.keys(record ?? {})),
    ...session.tabs.map((tab) => tab.fileId),
    session.activeFileId,
  ]
  const paths = new Set(
    stored.filter((id) => typeof id === "string" && id.toLowerCase().endsWith(".md")),
  )
  // No prototype: a stored id such as `constructor` must not find an inherited value.
  const ids: Record<string, string> = Object.create(null)
  if (paths.size === 0) return ids

  const walk = (items: TreeItem[]) => {
    for (const item of items) {
      if (item.type === "file" && item.id !== item.path && paths.has(item.path)) {
        ids[item.path] = item.id
      }
      if (item.children) walk(item.children)
      // The main note of a standalone database is listed only here.
      if (item.bundleMembers) walk(item.bundleMembers)
    }
  }
  walk(tree)
  return ids
}

/**
 * Apply the path -> id table (`sessionPathIds`) to a full persisted session, filtering out
 * any ids that no longer exist in the current vault tree (allIds).
 *
 * Returns plain data; the caller writes it into state / stores.
 */
export function applySessionRemap(
  session: SessionFile,
  pathToId: Record<string, string>,
  allIds: Set<string>,
  restoreSession: boolean,
): {
  viewModes: Record<string, string>
  primaryLayers: Record<string, string>
  contentWidths: Record<string, string>
  databaseTitleLabels: Record<string, string>
  nestedNotesPlacements: Record<string, string>
  lockedFileIds: string[]
  closedTreeIds: string[]
  viewPositions: Record<string, ViewPosition>
  tabs: { fileId: string; title: string }[]
  activeFileId: string
} {
  function remap(id: string): string {
    return pathToId[id] ?? id
  }

  // Locked files: remap and filter to existing ids.
  // A workshop page is not a file of the tree: its read mode is kept under `creative:<project>`.
  const lockedFileIds = session.locked
    .map(remap)
    .filter((id) => allIds.has(id) || id.startsWith("creative:"))
  const closedTreeIds = (session.closedTreeIds ?? []).map(remap).filter((id) => allIds.has(id))

  // View modes: remap + filter.
  const viewModes: Record<string, string> = {}
  for (const [id, mode] of Object.entries(session.viewModes)) {
    const nextId = remap(id)
    if (allIds.has(nextId)) viewModes[nextId] = mode
  }

  const primaryLayers: Record<string, string> = {}
  for (const [id, layer] of Object.entries(session.primaryLayers ?? {})) {
    primaryLayers[remap(id)] = layer
  }

  const nestedNotesPlacements: Record<string, string> = {}
  for (const [id, placement] of Object.entries(session.nestedNotesPlacements)) {
    const nextId = remap(id)
    if (allIds.has(nextId)) nestedNotesPlacements[nextId] = placement
  }

  // Content width overrides use the same stable ids as the other per-page
  // settings. Database ids are not present in the note tree, so preserve them
  // while still remapping legacy path ids when available.
  const contentWidths: Record<string, string> = {}
  for (const [id, width] of Object.entries(session.contentWidths ?? {})) {
    contentWidths[remap(id)] = width
  }

  const databaseTitleLabels: Record<string, string> = {}
  for (const [id, label] of Object.entries(session.databaseTitleLabels ?? {})) {
    databaseTitleLabels[remap(id)] = label
  }

  const viewPositions: Record<string, ViewPosition> = {}
  for (const [id, position] of Object.entries(sanitizeViewPositions(session.viewPositions))) {
    const nextId = remap(id)
    if (allIds.has(nextId)) viewPositions[nextId] = position
  }

  // Tabs: remap then filter; honour the restoreSession setting.
  const tabs = restoreSession
    ? session.tabs
        .map((e) => ({ ...e, fileId: remap(e.fileId) }))
        .filter((e) => hasRestorableTabFile(e.fileId, allIds))
    : []

  // Active file id: remapped but not filtered (caller finds the tab from valid list).
  const activeFileId = remap(session.activeFileId)

  return {
    viewModes,
    primaryLayers,
    contentWidths,
    databaseTitleLabels,
    nestedNotesPlacements,
    lockedFileIds,
    closedTreeIds,
    viewPositions,
    tabs,
    activeFileId,
  }
}

// ── Tree mutation patching ──────────────────────────────────────────────────

function normalizeTreePath(path: string): string {
  return path.replace(/\\/g, "/").replace(/\/+$/u, "")
}

function dirname(path: string): string | null {
  const normalized = normalizeTreePath(path)
  const slash = normalized.lastIndexOf("/")
  return slash > 0 ? normalized.slice(0, slash) : null
}

function basename(path: string): string {
  return normalizeTreePath(path).split("/").pop() ?? path
}

function displayName(path: string): string {
  return basename(path).replace(/\.(md|canvas|excalidraw)$/u, "") || basename(path)
}

function flattenTree(items: TreeItem[]): TreeItem[] {
  return items.flatMap((item) => [
    { ...item, children: undefined },
    ...(item.children ? flattenTree(item.children) : []),
  ])
}

/**
 * Refresh labels for stable-ID tabs from the newly indexed tree. External
 * rename/move events do not produce a frontend FsMutationResult, so their tab
 * titles must converge when refreshTree receives the updated item names.
 */
export function reconcileTreeBackedTabTitles(tabs: Tab[], tree: TreeItem[]): Tab[] {
  const titlesById = new Map(flattenTree(tree).map((item) => [item.id, item.name]))
  let changed = false
  const next = tabs.map((tab) => {
    const title = titlesById.get(tab.fileId)
    if (!title || title === tab.title) return tab
    changed = true
    return { ...tab, title }
  })
  return changed ? next : tabs
}

function commonDir(paths: string[]): string | null {
  if (paths.length < 2) return null
  const dirs = paths.map(dirname)
  if (dirs.some((dir) => dir === null)) return null
  const parts = (dirs[0] ?? "").split("/")
  let shared = parts.length
  for (const dir of dirs.slice(1)) {
    const current = (dir ?? "").split("/")
    shared = Math.min(
      shared,
      current.findIndex((part, index) => part !== parts[index]),
    )
    if (shared === -1) shared = Math.min(parts.length, current.length)
  }
  const value = parts.slice(0, shared).join("/")
  return value || null
}

function treeParentPath(item: TreeItem, itemsByPath: ReadonlyMap<string, TreeItem>): string | null {
  const itemPath = normalizeTreePath(item.path)
  let containerDir = dirname(itemPath)
  if (!containerDir) return null

  // A bundle main note represents its containing directory in the visual tree,
  // so its parent lives one filesystem level above that directory.
  if (
    item.bundleMembers ||
    (item.type === "file" && itemPath === `${containerDir}/${basename(containerDir)}.md`)
  ) {
    containerDir = dirname(containerDir)
    if (!containerDir) return null
  }

  // Regular files and folders inside a bundle are children of the bundle's
  // main note, not root rows. Checking this for every item type is important:
  // folder rows were previously detached whenever a mutation rebuilt the tree.
  const stem = `${containerDir}/${basename(containerDir)}`
  if (itemsByPath.has(`${stem}.md`)) return `${stem}.md`
  for (const extension of ["canvas", "excalidraw"]) {
    const path = `${stem}.${extension}`
    if (itemsByPath.get(path)?.bundleMembers) return path
  }
  return itemsByPath.has(containerDir) ? containerDir : null
}

function compareTreeItems(left: TreeItem, right: TreeItem): number {
  const typeOrder = (item: TreeItem) => (item.type === "folder" ? 0 : 1)
  return typeOrder(left) - typeOrder(right) || compareNames(left.name, right.name)
}

function sortTree(items: TreeItem[]): TreeItem[] {
  return items
    .map((item) => ({ ...item, children: item.children ? sortTree(item.children) : item.children }))
    .sort(compareTreeItems)
}

function reuseUnchangedTreeItems(previous: TreeItem[], next: TreeItem[]): TreeItem[] {
  const previousById = new Map<string, TreeItem>()
  const indexPrevious = (items: TreeItem[]) => {
    for (const item of items) {
      previousById.set(item.id, item)
      if (item.children) indexPrevious(item.children)
    }
  }
  indexPrevious(previous)

  const reconcile = (item: TreeItem): TreeItem => {
    const children = item.children?.map(reconcile)
    const candidate = previousById.get(item.id)
    const candidateChildren = candidate?.children
    const childrenMatch =
      children === undefined
        ? candidateChildren === undefined
        : candidateChildren !== undefined &&
          children.length === candidateChildren.length &&
          children.every((child, index) => child === candidateChildren[index])
    if (
      candidate &&
      candidate.path === item.path &&
      candidate.name === item.name &&
      candidate.type === item.type &&
      candidate.icon === item.icon &&
      candidate.created === item.created &&
      candidate.modified === item.modified &&
      candidate.bundleMembers === item.bundleMembers &&
      childrenMatch
    ) {
      return candidate
    }
    return children === item.children ? item : { ...item, children }
  }

  const reconciled = next.map(reconcile)
  return reconciled.length === previous.length &&
    reconciled.every((item, index) => item === previous[index])
    ? previous
    : reconciled
}

function insertCreatedNote(items: TreeItem[], note: TreeItem): TreeItem[] {
  const notePath = normalizeTreePath(note.path)
  const parentDir = dirname(notePath)
  const bundleParentPath = parentDir ? `${parentDir}/${basename(parentDir)}.md` : null
  let inserted = false

  const visit = (list: TreeItem[]): TreeItem[] => {
    let changed = false
    const next = list.map((item) => {
      if (normalizeTreePath(item.path) === notePath) {
        inserted = true
        changed = true
        return note
      }
      if (
        !inserted &&
        parentDir &&
        (normalizeTreePath(item.path) === parentDir ||
          normalizeTreePath(item.path) === bundleParentPath ||
          (item.bundleMembers && dirname(item.path) === parentDir))
      ) {
        inserted = true
        changed = true
        const children = item.children ?? []
        const existingIndex = children.findIndex(
          (child) => normalizeTreePath(child.path) === notePath,
        )
        const nextChildren =
          existingIndex === -1
            ? [...children, note]
            : children.map((child, index) => (index === existingIndex ? note : child))
        return { ...item, children: nextChildren.sort(compareTreeItems) }
      }
      if (!item.children) return item
      const children = visit(item.children)
      if (children === item.children) return item
      changed = true
      return { ...item, children }
    })
    return changed ? next : list
  }

  const next = visit(items)
  return inserted ? next : [...items, note].sort(compareTreeItems)
}

/**
 * Every path a mutation touched, for asking the backend to refresh exactly those (the same set
 * the backend collects as `mutation_paths`).
 */
export function mutationPaths(result: FsMutationResult): string[] {
  const paths = new Set<string>()
  if (result.primaryPath) paths.add(result.primaryPath)
  for (const change of result.pathChanges) {
    if (change.oldPath) paths.add(change.oldPath)
    if (change.newPath) paths.add(change.newPath)
  }
  for (const deleted of result.deletedPaths) paths.add(deleted)
  return [...paths]
}

/**
 * Apply a filesystem mutation to the already-loaded tree. The operation never
 * reads disk: it only moves/removes existing nodes and inserts a newly indexed
 * markdown note. Complex operations without enough metadata (such as a raw
 * standalone-canvas move) deliberately keep using refreshTree at the caller.
 */
export function applyTreePatch(items: TreeItem[], result: FsMutationResult): TreeItem[] {
  const createdPaths = result.pathChanges.filter(
    (change) => !change.oldPath && Boolean(change.newPath),
  )
  const isSimpleNoteCreation =
    createdPaths.length === 1 &&
    result.pathChanges.every((change) => !change.oldPath) &&
    result.deletedPaths.length === 0 &&
    (result.deletedIds?.length ?? 0) === 0 &&
    Boolean(result.primaryPath)
  if (isSimpleNoteCreation) {
    const path = normalizeTreePath(result.primaryPath!)
    return insertCreatedNote(items, {
      // A degraded index can leave primaryId empty even though the file was
      // created successfully. Keep it visible and renameable using its path;
      // the next vault sync can replace this fallback with the stable id.
      id: result.primaryId ?? path,
      path,
      name: displayName(path),
      type: "file",
      icon: "file",
    })
  }

  const pathMap = new Map(
    result.pathChanges
      .filter((change) => change.oldPath && change.newPath)
      .map((change) => [normalizeTreePath(change.oldPath), normalizeTreePath(change.newPath)]),
  )
  const deletedIds = new Set(result.deletedIds ?? [])
  const deletedPaths = new Set(result.deletedPaths.map(normalizeTreePath))
  const absorbedCanvasPaths = new Set(
    result.primaryId
      ? result.pathChanges
          .filter(
            (change) => change.oldPath.endsWith(".canvas") && change.newPath.endsWith(".canvas"),
          )
          .map((change) => normalizeTreePath(change.oldPath))
      : [],
  )

  const flat = flattenTree(items).filter(
    (item) =>
      !deletedIds.has(item.id) &&
      !deletedPaths.has(normalizeTreePath(item.path)) &&
      !absorbedCanvasPaths.has(normalizeTreePath(item.path)),
  )
  const folderMovePrefixes = [...pathMap.entries()]
    .filter(([oldPath]) =>
      flat.some((item) => item.type === "folder" && normalizeTreePath(item.path) === oldPath),
    )
    .sort(([left], [right]) => right.length - left.length)

  const oldPaths = [...pathMap.keys()]
  const newPaths = [...pathMap.values()]
  const primaryPath = result.primaryPath ? normalizeTreePath(result.primaryPath) : null
  const primaryIsFolder = primaryPath !== null && !basename(primaryPath).includes(".")
  const oldFolder = commonDir(oldPaths) ?? (primaryIsFolder ? dirname(oldPaths[0] ?? "") : null)
  const newFolder = primaryIsFolder ? primaryPath : commonDir(newPaths)
  const hasMovedFolder =
    oldFolder !== null &&
    newFolder !== null &&
    primaryIsFolder &&
    primaryPath === newFolder &&
    flat.some((item) => item.type === "folder" && normalizeTreePath(item.path) === oldFolder)

  const next: TreeItem[] = flat.map((item) => {
    const oldPath = normalizeTreePath(item.path)
    const explicitPath = pathMap.get(oldPath)
    const folderMove = folderMovePrefixes.find(
      ([folderPath]) => oldPath === folderPath || oldPath.startsWith(`${folderPath}/`),
    )
    const nextPath =
      explicitPath ??
      (folderMove ? `${folderMove[1]}${oldPath.slice(folderMove[0].length)}` : undefined) ??
      (hasMovedFolder &&
      oldFolder &&
      newFolder &&
      (oldPath === oldFolder || oldPath.startsWith(`${oldFolder}/`))
        ? `${newFolder}${oldPath.slice(oldFolder.length)}`
        : oldPath)
    const members = item.bundleMembers
      ?.filter((member) => !deletedPaths.has(normalizeTreePath(member.path)))
      .map((member) => {
        const path = remapPath(member.path, result.pathChanges)
        if (path === member.path) return member
        const id =
          member.id === member.path
            ? path
            : member.id === `${member.type}:${member.path}`
              ? `${member.type}:${path}`
              : member.id
        return {
          ...member,
          path,
          id,
          name: member.type === "database" ? member.name : displayName(path),
        }
      })
    const membersUnchanged =
      members?.length === item.bundleMembers?.length &&
      members?.every((member, index) => member === item.bundleMembers?.[index])
    return {
      ...item,
      id:
        item.type === "folder"
          ? `folder:${nextPath}`
          : item.bundleMembers && item.id === item.path
            ? nextPath
            : item.type === "canvas" || item.type === "sketch"
              ? `${item.type}:${nextPath}`
              : item.id,
      path: nextPath,
      bundleMembers: membersUnchanged ? item.bundleMembers : members,
      name: displayName(nextPath),
      children: undefined,
    }
  })

  if (result.primaryPath) {
    const path = normalizeTreePath(result.primaryPath)
    const alreadyPresent = next.some(
      (item) =>
        (result.primaryId ? item.id === result.primaryId : normalizeTreePath(item.path) === path) ||
        (item.bundleMembers && dirname(item.path) === path),
    )
    if (!alreadyPresent) {
      next.push({
        // A missing primary id means the index is degraded; the path remains
        // a usable temporary identity until the next vault sync.
        id: result.primaryId ?? path,
        path,
        name: displayName(path),
        type: "file",
        icon: "file",
      })
    }
  }

  const byPath = new Map(next.map((item) => [item.path, { ...item, children: [] as TreeItem[] }]))
  const roots: TreeItem[] = []
  for (const item of byPath.values()) {
    const parentPath = treeParentPath(item, byPath)
    const parent = parentPath ? byPath.get(parentPath) : undefined
    if (parent) parent.children!.push(item)
    else roots.push(item)
  }

  function restoreOptionalChildren(item: TreeItem): TreeItem {
    const children = item.children?.map(restoreOptionalChildren)
    return {
      ...item,
      children: children?.length ? children : item.type === "folder" ? [] : undefined,
    }
  }

  return reuseUnchangedTreeItems(items, sortTree(roots).map(restoreOptionalChildren))
}

/**
 * Reparent selected rows immediately while the filesystem move is in flight.
 * Paths are intentionally left untouched: the authoritative mutation result
 * remaps them once the backend completes, while this keeps the tree stable
 * during the operation.
 */
export function moveTreeItemsOptimistically(
  items: TreeItem[],
  sourceIds: string[],
  targetId: string | null,
): TreeItem[] {
  const selected = new Set(sourceIds)
  if (selected.size === 0) return items

  const moved: TreeItem[] = []
  function extract(list: TreeItem[]): TreeItem[] {
    const remaining: TreeItem[] = []
    for (const item of list) {
      if (selected.has(item.id)) {
        moved.push(item)
        continue
      }
      if (item.children) {
        remaining.push({ ...item, children: extract(item.children) })
      } else {
        remaining.push(item)
      }
    }
    return remaining
  }

  const remaining = extract(items)
  if (moved.length === 0) return items
  if (!targetId) return [...remaining, ...moved]

  let inserted = false
  function insert(list: TreeItem[]): TreeItem[] {
    return list.map((item) => {
      if (item.id === targetId) {
        inserted = true
        return { ...item, children: [...(item.children ?? []), ...moved] }
      }
      return item.children ? { ...item, children: insert(item.children) } : item
    })
  }

  const next = insert(remaining)
  return inserted ? next : items
}

/** Insert a pending row without rebuilding unrelated branches of the tree. */
export function insertTreeItemOptimistically(
  items: TreeItem[],
  parentId: string | null,
  pendingItem: TreeItem,
): TreeItem[] {
  const insertSorted = (list: TreeItem[]) => [...list, pendingItem].sort(compareTreeItems)
  if (!parentId) return insertSorted(items)

  let inserted = false
  const visit = (list: TreeItem[]): TreeItem[] => {
    let changed = false
    const next = list.map((item) => {
      if (item.id === parentId) {
        inserted = true
        changed = true
        return { ...item, children: insertSorted(item.children ?? []) }
      }
      if (!item.children) return item
      const children = visit(item.children)
      if (children === item.children) return item
      changed = true
      return { ...item, children }
    })
    return changed ? next : list
  }

  const next = visit(items)
  return inserted ? next : items
}

export function removeTreeItem(items: TreeItem[], id: string): TreeItem[] {
  let changed = false
  const next: TreeItem[] = []
  for (const item of items) {
    if (item.id === id) {
      changed = true
      continue
    }
    if (item.children) {
      const children = removeTreeItem(item.children, id)
      if (children !== item.children) {
        changed = true
        next.push({ ...item, children })
        continue
      }
    }
    next.push(item)
  }
  return changed ? next : items
}
