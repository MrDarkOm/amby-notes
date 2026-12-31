import { StorageOperationError } from "./operation-error"
import i18n from "@/lib/i18n"
import {
  NoteRevisionConflictError,
  type IdMigrationRecovery,
  type IdMigrationRecoveryAction,
  type LoadVaultResult,
  type PathsRefresh,
  type NoteReadOutcome,
  type SearchResult,
  type TreeItem,
  type WriteNoteOutcome,
} from "./types"
import { FILE_PREFIX, WEB_VAULT } from "./web-tree"
import { splitWebFrontmatter, webRevision } from "./web-frontmatter"
import { searchWebNotes } from "./web-search"
import {
  webGet,
  webSet,
  webGetTree,
  webDefaultContent,
  webFindItem,
  webTreeWithBundleMembers,
} from "./web-adapter-store"
import { WebProjectAdapter } from "./web-project-adapter"

/** Opening the vault, reading and writing notes. */
export class WebNotesAdapter extends WebProjectAdapter {
  async androidVaultAccess(): Promise<boolean> {
    return false
  }

  async pickAndroidVault(): Promise<string | null> {
    throw new StorageOperationError("invalidPath", "Native picker unavailable")
  }

  async openVault(): Promise<string | null> {
    return WEB_VAULT
  }

  async startVaultWatcher(_vaultPath: string): Promise<void> {}

  async stopVaultWatcher(): Promise<void> {}

  async loadVaultData(_vaultPath: string): Promise<LoadVaultResult> {
    const tree = webGetTree()
    return {
      generation: 0,
      vaultPath: WEB_VAULT,
      tree: webTreeWithBundleMembers(tree),
      sync: { inserted: 0, updated: 0, deleted: 0, warnings: [] },
    }
  }

  async loadActiveVaultData(): Promise<LoadVaultResult> {
    return this.loadVaultData(WEB_VAULT)
  }

  async reindexActiveVaultData(): Promise<LoadVaultResult> {
    return this.loadVaultData(WEB_VAULT)
  }

  // The browser fallback has no watcher and no index to update by path: the caller reloads.
  async refreshVaultPaths(_paths: string[]): Promise<PathsRefresh | null> {
    return null
  }

  async applyIdMigration(_vaultPath: string): Promise<void> {}

  async inspectIdMigrations(_vaultPath: string): Promise<IdMigrationRecovery[]> {
    return []
  }

  async recoverIdMigration(
    _vaultPath: string,
    _journalPath: string,
    _action: IdMigrationRecoveryAction,
  ): Promise<IdMigrationRecovery> {
    throw new Error(i18n.t("errors.localHistoryDesktopOnly"))
  }

  async listFiles(_vaultPath: string): Promise<TreeItem[]> {
    return webGetTree()
  }

  async searchNotes(query: string): Promise<SearchResult[]> {
    return searchWebNotes(query, webGetTree(), (noteId) => this.readNote(WEB_VAULT, noteId))
  }

  async readFile(path: string): Promise<string> {
    const stored = webGet(FILE_PREFIX + path)
    if (stored !== null) return stored
    if (webFindItem(webGetTree(), path)) return webDefaultContent(path)
    throw new StorageOperationError("notFound", i18n.t("errors.pathNotFound", { path }))
  }

  async readNote(_vaultPath: string, noteId: string): Promise<NoteReadOutcome> {
    const source = await this.readFile(noteId)
    const body = splitWebFrontmatter(source)?.body ?? source
    return { content: body, revision: webRevision(body), source }
  }

  // The browser adapter is a development fallback with no external writers, so
  // it keeps no file revisions and never reports a conflict.
  async writeFile(path: string, content: string, _expectedRevision?: string): Promise<string> {
    webSet(FILE_PREFIX + path, content)
    return ""
  }

  async getFileRevision(_path: string): Promise<string> {
    return ""
  }

  async writeNote(
    _vaultPath: string,
    noteId: string,
    content: string,
    _expectedGeneration: number | null,
    expectedRevision: string,
    _originWindow: string,
  ): Promise<WriteNoteOutcome> {
    const current = await this.readFile(noteId)
    const frontmatter = splitWebFrontmatter(current)
    const currentBody = frontmatter?.body ?? current
    const actualRevision = webRevision(currentBody)
    if (actualRevision !== expectedRevision) throw new NoteRevisionConflictError(actualRevision)
    await this.writeFile(noteId, `${frontmatter?.envelope ?? ""}${content}`)
    return {
      path: noteId,
      revision: webRevision(content),
      indexState: "healthy",
      warnings: [],
    }
  }

  async restoreDeletedNote(
    _vaultPath: string,
    _noteId: string,
    path: string,
    content: string,
    sourceTemplate: string,
    _expectedGeneration: number | null,
    _originWindow: string,
  ): Promise<WriteNoteOutcome> {
    if (webGet(FILE_PREFIX + path) !== null) {
      throw new Error("The deleted note path reappeared; refusing to overwrite it")
    }
    const template = splitWebFrontmatter(sourceTemplate)
    const source = `${template?.envelope ?? ""}${content}`
    webSet(FILE_PREFIX + path, source)
    return {
      path,
      revision: webRevision(content),
      indexState: "healthy",
      warnings: [],
    }
  }

  async saveConflictCopy(path: string, content: string): Promise<string> {
    const extensionStart = path.lastIndexOf(".")
    const stem = extensionStart > path.lastIndexOf("/") ? path.slice(0, extensionStart) : path
    const extension = extensionStart > path.lastIndexOf("/") ? path.slice(extensionStart) : ""
    let copyPath = `${stem}.${crypto.randomUUID()}-conflict${extension}`
    while (webGet(FILE_PREFIX + copyPath) !== null) {
      copyPath = `${stem}.${crypto.randomUUID()}-conflict${extension}`
    }
    webSet(FILE_PREFIX + copyPath, content)
    return copyPath
  }
}
