import { StorageOperationError } from "./operation-error"
import i18n from "@/lib/i18n"
import { FILE_PREFIX, WEB_VAULT } from "./web-tree"
import { withWebStorage } from "./web-storage-error"
import type {
  FsMutationResult,
  UndoRecord,
  LayerKind,
  LayerResult,
  NoteLayers,
  PathChange,
  TreeItem,
} from "./types"
import { isValidItemName } from "./item-name"
import {
  metadataStorage,
  webGet,
  webSet,
  webRemove,
  pathDir,
  pathBase,
  pathStem,
  joinPath,
  isBundleMainPath,
  webGetTree,
  webSaveTree,
  webFindItem,
  webMapTreeIds,
  webUpdateItem,
  webRemoveItem,
  webBundleMembers,
  webFindBundleFolder,
  requireWebRoot,
  webRequireBundleFileMutation,
  webCollectFileIds,
  webApplyPathChanges,
  webSupernotesEnabled,
  requireWebSupernotes,
  webEnsureBundle,
  webAddChild,
  webCreateDrawing,
} from "./web-adapter-store"
import { refuseStorage } from "./web-refusals"
import { WebNotesAdapter } from "./web-notes-adapter"

/** Creating, renaming, moving and deleting items and layers. */
export class WebMutationsAdapter extends WebNotesAdapter {
  async createNote(
    _vaultPath: string,
    parentPath: string,
    rawName: string,
  ): Promise<FsMutationResult> {
    const name = rawName.trim()
    if (!isValidItemName(name)) {
      throw new StorageOperationError("invalidPath", i18n.t("errors.pathNotFound", { path: name }))
    }
    let tree = webGetTree()
    let targetParentId: string | null
    let targetDir: string
    const parent = webFindItem(tree, parentPath)
    const bundleFolder = parent ? null : webFindBundleFolder(tree, parentPath)
    const pathChanges: PathChange[] = []

    if (parent?.type === "file") {
      requireWebSupernotes()
      const ensured = webEnsureBundle(parentPath)
      tree = ensured.tree
      pathChanges.push(...ensured.changes)
      targetParentId = ensured.notePath
      targetDir = pathDir(ensured.notePath)
    } else if (parent?.type === "folder") {
      targetParentId = parentPath
      targetDir = parentPath
    } else {
      if (!bundleFolder) requireWebRoot(parentPath)
      targetParentId = bundleFolder?.id ?? null
      targetDir = parentPath
    }

    const primaryPath = joinPath(targetDir, `${name}.md`)
    if (webFindItem(tree, primaryPath))
      throw new StorageOperationError(
        "alreadyExists",
        i18n.t("errors.noteExists", { path: primaryPath }),
      )

    const child: TreeItem = {
      id: primaryPath,
      path: primaryPath,
      name,
      type: "file",
      icon: "file",
    }
    const nextTree = webAddChild(tree, targetParentId, child)
    webSet(FILE_PREFIX + primaryPath, "")
    webSaveTree(nextTree)

    return {
      primaryId: primaryPath,
      primaryPath,
      pathChanges: [...pathChanges, { oldPath: "", newPath: primaryPath }],
      deletedPaths: [],
    }
  }

  // The note modules render templates and read their settings in Rust; the browser adapter
  // has neither, so it says so instead of creating a different note.
  readonly listNoteTemplates = refuseStorage("Templates require the desktop runtime")
  readonly readNoteTemplate = refuseStorage("Templates require the desktop runtime")
  readonly createNoteFromTemplate = refuseStorage("Templates require the desktop runtime")
  readonly createNoteTemplate = refuseStorage("Templates require the desktop runtime")
  readonly openDailyNote = refuseStorage("Daily notes require the desktop runtime")

  async createFolder(vaultPath: string, rawName: string): Promise<string> {
    const name = rawName.trim()
    const path = joinPath(vaultPath, name)
    const tree = webGetTree()
    if (!isValidItemName(name)) {
      throw new StorageOperationError("invalidPath", i18n.t("errors.pathNotFound", { path }))
    }
    if (webFindItem(tree, path)) {
      throw new StorageOperationError("alreadyExists", i18n.t("errors.noteExists", { path }))
    }
    const parent = webFindItem(tree, vaultPath) ?? webFindBundleFolder(tree, vaultPath)
    if (!parent) requireWebRoot(vaultPath)
    const folder: TreeItem = {
      id: path,
      path,
      name,
      type: "folder",
      icon: "folder",
      children: [],
    }
    webSaveTree(webAddChild(tree, parent?.id ?? null, folder))
    return path
  }

  async createCanvasFile(
    _vaultPath: string,
    parentPath: string | null,
    name: string,
  ): Promise<string> {
    return webCreateDrawing("canvas", parentPath, name)
  }

  async attachCanvasToNote(_vaultPath: string, canvasPath: string): Promise<FsMutationResult> {
    requireWebSupernotes()
    const dir = pathDir(canvasPath)
    const stem = pathStem(canvasPath)
    const content = webGet(FILE_PREFIX + canvasPath) ?? "{}\n"

    let name = stem
    let i = 2
    while (webFindItem(webGetTree(), joinPath(dir, `${name}.md`))) {
      name = `${stem}-${i}`
      i += 1
    }
    const createRes = await this.createNote(dir, dir, name)
    const created = createRes.primaryPath ?? joinPath(dir, `${name}.md`)
    const ensured = webEnsureBundle(created)
    const bundleDir = pathDir(ensured.notePath)
    const layerPath = joinPath(bundleDir, `${pathStem(ensured.notePath)}.canvas`)
    webSet(FILE_PREFIX + layerPath, content)
    webRemove(FILE_PREFIX + canvasPath)
    const removed = webRemoveItem(webGetTree(), `canvas:${canvasPath}`)
    webSaveTree(removed.tree)

    return {
      primaryId: ensured.notePath,
      primaryPath: ensured.notePath,
      pathChanges: [...createRes.pathChanges, ...ensured.changes],
      deletedPaths: [],
      deletedIds: [],
    }
  }

  async createSketchFile(
    _vaultPath: string,
    parentPath: string | null,
    name: string,
  ): Promise<string> {
    return webCreateDrawing("sketch", parentPath, name)
  }

  async attachSketchToNote(_vaultPath: string, sketchPath: string): Promise<FsMutationResult> {
    requireWebSupernotes()
    const dir = pathDir(sketchPath)
    const stem = pathStem(sketchPath)
    const content = webGet(FILE_PREFIX + sketchPath) ?? "{}\n"

    let name = stem
    let i = 2
    while (webFindItem(webGetTree(), joinPath(dir, `${name}.md`))) {
      name = `${stem}-${i}`
      i += 1
    }
    const createRes = await this.createNote(dir, dir, name)
    const created = createRes.primaryPath ?? joinPath(dir, `${name}.md`)
    const ensured = webEnsureBundle(created)
    const bundleDir = pathDir(ensured.notePath)
    const layerPath = joinPath(bundleDir, `${pathStem(ensured.notePath)}.excalidraw`)
    webSet(FILE_PREFIX + layerPath, content)
    webRemove(FILE_PREFIX + sketchPath)
    const removed = webRemoveItem(webGetTree(), `sketch:${sketchPath}`)
    webSaveTree(removed.tree)

    return {
      primaryId: ensured.notePath,
      primaryPath: ensured.notePath,
      pathChanges: [...createRes.pathChanges, ...ensured.changes],
      deletedPaths: [],
      deletedIds: [],
    }
  }

  async renameItem(
    _vaultPath: string,
    path: string,
    rawNewName: string,
  ): Promise<FsMutationResult> {
    const newName = rawNewName.trim()
    if (!isValidItemName(newName)) {
      throw new StorageOperationError("invalidPath", i18n.t("errors.pathNotFound", { path }))
    }
    webRequireBundleFileMutation(path)
    const tree = webGetTree()
    const folder = webFindBundleFolder(tree, path)
    const item = webFindItem(tree, path) ?? folder
    if (!item) throw new StorageOperationError("notFound", i18n.t("errors.pathNotFound", { path }))

    const sourcePath = item.path
    const ext = sourcePath.split(".").pop() || "md"
    const oldIds = webCollectFileIds(item)
    const oldPrefix = isBundleMainPath(sourcePath) ? pathDir(sourcePath) : sourcePath
    const newPrefix = isBundleMainPath(sourcePath)
      ? joinPath(pathDir(pathDir(sourcePath)), newName)
      : joinPath(
          pathDir(sourcePath),
          item.type === "file" || item.type === "canvas" || item.type === "sketch"
            ? `${newName}.${ext}`
            : newName,
        )
    const primaryPath = isBundleMainPath(sourcePath)
      ? joinPath(newPrefix, `${newName}.${ext}`)
      : newPrefix
    if (
      primaryPath !== sourcePath &&
      (webFindItem(tree, primaryPath) ||
        webFindItem(tree, newPrefix) ||
        webFindBundleFolder(tree, newPrefix))
    ) {
      throw new StorageOperationError(
        "alreadyExists",
        i18n.t("errors.noteExists", { path: primaryPath }),
      )
    }

    const pathChanges = oldIds.map((oldPath) => ({
      oldPath,
      newPath:
        oldPath === sourcePath
          ? primaryPath
          : isBundleMainPath(oldPath) && pathDir(oldPath) === oldPrefix
            ? joinPath(newPrefix, `${newName}.${oldPath.split(".").pop()}`)
            : oldPath.replace(oldPrefix, newPrefix),
    }))
    webApplyPathChanges(pathChanges)
    if (folder) pathChanges.push({ oldPath: path, newPath: newPrefix })

    const nextTree = webUpdateItem(tree, item.id, (current) => {
      const updated = webMapTreeIds([current], (id) => {
        if (id === sourcePath) return primaryPath
        return id.replace(oldPrefix, newPrefix)
      })[0]
      return { ...updated, name: newName }
    })
    webSaveTree(nextTree)
    withWebStorage(() =>
      metadataStorage.remapIconsFavorites(WEB_VAULT, oldPrefix, newPrefix, pathChanges),
    )

    return {
      primaryId: folder ? `folder:${newPrefix}` : primaryPath,
      primaryPath: folder ? newPrefix : primaryPath,
      pathChanges,
      deletedPaths: [],
      deletedIds: [],
    }
  }

  async moveItem(
    vaultPath: string,
    sourcePath: string,
    targetPath: string,
  ): Promise<FsMutationResult> {
    webRequireBundleFileMutation(sourcePath)
    let tree = webGetTree()
    const sourceFolder = webFindBundleFolder(tree, sourcePath)
    const source = webFindItem(tree, sourcePath) ?? sourceFolder
    const targetFolder = webFindBundleFolder(tree, targetPath)
    const target = targetPath === vaultPath ? null : webFindItem(tree, targetPath)
    if (!source || (targetPath !== vaultPath && !target && !targetFolder))
      throw new StorageOperationError("notFound", i18n.t("errors.moveTargetNotFound"))
    // Taking the folder out of the tree first would lose it together with its target.
    if (`${targetPath}/`.startsWith(`${sourcePath}/`))
      throw new StorageOperationError("invalidPath", i18n.t("errors.moveTargetNotFound"))

    const pathChanges: PathChange[] = []
    let targetParentId: string | null = null
    let targetDir = vaultPath
    if (target) {
      targetParentId = targetPath
      targetDir = target.type === "file" ? pathDir(targetPath) : targetPath
    }
    if (targetFolder) {
      targetParentId = targetFolder.id
      targetDir = targetPath
    }
    if (target?.type === "file") {
      requireWebSupernotes()
      const ensured = webEnsureBundle(targetPath)
      tree = ensured.tree
      pathChanges.push(...ensured.changes)
      targetParentId = ensured.notePath
      targetDir = pathDir(ensured.notePath)
    }

    const removed = webRemoveItem(tree, source.id)
    if (!removed.item) throw new Error(i18n.t("errors.sourceNotFound", { path: sourcePath }))
    const sourceRoot = isBundleMainPath(source.path) ? pathDir(source.path) : source.path
    const sourceRootName = pathBase(sourceRoot)
    const newRoot = joinPath(targetDir, sourceRootName)
    const primaryPath = isBundleMainPath(source.path)
      ? joinPath(newRoot, pathBase(source.path))
      : joinPath(targetDir, pathBase(source.path))
    if (
      webFindItem(tree, primaryPath) ||
      webFindItem(tree, newRoot) ||
      webFindBundleFolder(tree, newRoot)
    ) {
      throw new StorageOperationError(
        "alreadyExists",
        i18n.t("errors.noteExists", { path: primaryPath }),
      )
    }
    const sourceIds = webCollectFileIds(removed.item)
    const sourceChanges = sourceIds.map((oldPath) => ({
      oldPath,
      newPath: oldPath === source.path ? primaryPath : oldPath.replace(sourceRoot, newRoot),
    }))
    webApplyPathChanges(sourceChanges)

    const moved = {
      ...webMapTreeIds([removed.item], (id) => {
        if (id === source.path) return primaryPath
        return id.replace(sourceRoot, newRoot)
      })[0],
    }
    const nextTree = webAddChild(removed.tree, targetParentId, moved)
    webSaveTree(nextTree)
    withWebStorage(() =>
      metadataStorage.remapIconsFavorites(WEB_VAULT, sourceRoot, newRoot, [
        ...pathChanges,
        ...sourceChanges,
      ]),
    )

    return {
      primaryId: sourceFolder ? `folder:${newRoot}` : primaryPath,
      primaryPath: sourceFolder ? newRoot : primaryPath,
      pathChanges: [
        ...pathChanges,
        ...sourceChanges,
        ...(sourceFolder ? [{ oldPath: sourcePath, newPath: newRoot }] : []),
      ],
      deletedPaths: [],
      deletedIds: [],
    }
  }

  async deleteItem(_vaultPath: string, path: string): Promise<FsMutationResult> {
    const tree = webGetTree()
    if (isBundleMainPath(path) && !webSupernotesEnabled()) {
      const dir = pathDir(path)
      const main = webFindBundleFolder(tree, dir)
      if (!main || (main.path !== path && webGet(FILE_PREFIX + path) === null)) {
        throw new StorageOperationError("notFound", i18n.t("errors.pathNotFound", { path }))
      }
      if (main.path === path) {
        const next = webBundleMembers(path)?.[0] ?? {
          id: dir,
          path: dir,
          name: pathBase(dir),
          type: "folder" as const,
          icon: "folder",
        }
        webSaveTree(webUpdateItem(tree, main.id, () => ({ ...next, children: main.children })))
      }
      webRemove(FILE_PREFIX + path)
      return {
        primaryId: null,
        primaryPath: null,
        pathChanges: [],
        deletedPaths: [path],
        deletedIds: main.path === path ? [main.id] : [path],
      }
    }
    const folder = webFindBundleFolder(tree, path)
    const removed = webRemoveItem(tree, folder?.id ?? path)
    if (!removed.item)
      throw new StorageOperationError("notFound", i18n.t("errors.pathNotFound", { path }))
    const deletedPaths = removed.item ? webCollectFileIds(removed.item) : [path]
    for (const deletedPath of deletedPaths) webRemove(FILE_PREFIX + deletedPath)
    webSaveTree(removed.tree)
    return {
      primaryId: null,
      primaryPath: null,
      pathChanges: [],
      deletedPaths: folder ? [...deletedPaths, path] : deletedPaths,
      deletedIds: folder ? [...deletedPaths, `folder:${path}`] : deletedPaths,
    }
  }

  /** The browser has no restorable archive; deleting here would be permanent, so it refuses. */
  async archiveItem(_vaultPath: string, _path: string): Promise<FsMutationResult> {
    throw new StorageOperationError("operationFailed", i18n.t("errors.archiveDesktopOnly"))
  }

  // The browser adapter keeps no history versions: nothing it does is offered for undo.
  async undoMutation(_record: UndoRecord): Promise<FsMutationResult> {
    throw new StorageOperationError("undoUnavailable", "Undo is desktop only")
  }

  async beginMerge(_targetPath: string): Promise<string | null> {
    return null
  }

  async finishMerge(
    vaultPath: string,
    sourcePath: string,
    _targetPath: string,
    _snapshotId: string,
  ): Promise<FsMutationResult> {
    return this.deleteItem(vaultPath, sourcePath)
  }

  async noteLayers(notePath: string): Promise<NoteLayers> {
    const stem = pathStem(notePath)
    const dir = pathDir(notePath)
    const isBundle = pathBase(dir) === stem
    const ext = notePath.split(".").pop()?.toLowerCase()
    return {
      note: isBundle ? webGet(FILE_PREFIX + joinPath(dir, `${stem}.md`)) !== null : ext === "md",
      canvas: isBundle
        ? webGet(FILE_PREFIX + joinPath(dir, `${stem}.canvas`)) !== null
        : ext === "canvas",
      sketch: isBundle
        ? webGet(FILE_PREFIX + joinPath(dir, `${stem}.excalidraw`)) !== null
        : ext === "excalidraw",
      database:
        isBundle &&
        (webGet(FILE_PREFIX + joinPath(dir, `${stem}.json`)) !== null ||
          webGet(FILE_PREFIX + joinPath(dir, "ambd.json")) !== null ||
          webGet(FILE_PREFIX + joinPath(dir, "Metadata.md")) !== null),
    }
  }

  async createLayer(notePath: string, kind: LayerKind): Promise<LayerResult> {
    requireWebSupernotes()
    if (kind === "database") {
      throw new Error("Database layer creation is unavailable until DB-10")
    }
    const ensured = webEnsureBundle(notePath)
    const stem = pathStem(ensured.notePath)
    const dir = pathDir(ensured.notePath)
    const extension = kind === "sketch" ? "excalidraw" : kind === "canvas" ? "canvas" : "md"
    const layerPath = joinPath(dir, `${stem}.${extension}`)
    if (webGet(FILE_PREFIX + layerPath) === null) {
      webSet(FILE_PREFIX + layerPath, extension === "md" ? "" : "{}\n")
    }
    return { notePath: ensured.notePath, layerPath, kind, pathChanges: ensured.changes }
  }

  async unlinkLayer(
    _vaultPath: string,
    notePath: string,
    kind: LayerKind,
  ): Promise<FsMutationResult> {
    requireWebSupernotes()
    if (kind === "database") {
      throw new Error("Legacy database layers are read-only until DB-10")
    }
    const dir = pathDir(notePath)
    const parentDir = pathDir(dir)
    const stem = pathStem(notePath)
    const ext = kind === "sketch" ? "excalidraw" : kind === "canvas" ? "canvas" : "md"
    const oldPath = joinPath(dir, `${stem}.${ext}`)
    const newStem = `${stem}_ul`
    let newPath = joinPath(parentDir, `${newStem}.${ext}`)
    let i = 2
    while (webGet(FILE_PREFIX + newPath) !== null) {
      newPath = joinPath(parentDir, `${newStem}_${i}.${ext}`)
      i += 1
    }
    const content = webGet(FILE_PREFIX + oldPath)
    if (content === null) throw new Error(i18n.t("errors.layerNotFound", { path: oldPath }))
    webSet(FILE_PREFIX + newPath, content)
    webRemove(FILE_PREFIX + oldPath)
    return {
      primaryId: null,
      primaryPath: notePath,
      pathChanges: [],
      deletedPaths: [],
      deletedIds: [],
    }
  }

  async deleteLayer(
    _vaultPath: string,
    notePath: string,
    kind: LayerKind,
  ): Promise<FsMutationResult> {
    requireWebSupernotes()
    if (kind === "database") {
      throw new Error("Legacy database layers are read-only until DB-10")
    }
    const dir = pathDir(notePath)
    const stem = pathStem(notePath)
    const extension = kind === "sketch" ? "excalidraw" : kind === "canvas" ? "canvas" : "md"
    const layerPath = joinPath(dir, `${stem}.${extension}`)
    webRemove(FILE_PREFIX + layerPath)
    return {
      primaryId: null,
      primaryPath: notePath,
      pathChanges: [],
      deletedPaths: [],
      deletedIds: [],
    }
  }
}
