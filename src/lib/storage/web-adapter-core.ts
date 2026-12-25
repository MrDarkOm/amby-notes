import { ExternalOpenError } from "./external-error"
import type { StoragePort } from "./port"
import { WEB_VAULT } from "./web-tree"
import { withWebStorage } from "./web-storage-error"
import type {
  IconsFavorites,
  CredentialInfo,
  ImportedAsset,
  ImportFilesResult,
  PageInfo,
} from "./types"
import { isAppDataName, isVaultMetaName } from "./metadata-names"
import { metadataStorage, requireMetadataName } from "./web-adapter-store"
import { WebHistoryAdapter } from "./web-history-adapter"

/**
 * Browser storage port implementation. Kept behind the public adapter façade
 * so caller imports remain stable while browser-only domains are isolated.
 * Each area is a class of its own, chained down to this one.
 */
export class WebAdapterCore extends WebHistoryAdapter implements StoragePort {
  async openInExplorer(_path: string): Promise<void> {}

  async revealVaultFolder(_id: string): Promise<void> {
    // Browser development has no folders on disk to show.
    throw new ExternalOpenError("Unavailable")
  }

  async revealAppDataFolder(): Promise<void> {
    throw new ExternalOpenError("Unavailable")
  }

  async saveAttachmentCopy(_notePath: string, _attachmentPath: string): Promise<string | null> {
    return null
  }

  async openAttachment(_notePath: string, _attachmentPath: string): Promise<void> {
    // Browser development has no files on disk to hand to a system program.
    throw new ExternalOpenError("Unavailable")
  }

  async fetchPageInfo(_address: string): Promise<PageInfo> {
    // A page cannot ask another site for its title; only the desktop app does.
    throw new ExternalOpenError("Unavailable")
  }

  async openWebAddress(address: string): Promise<void> {
    if (!/^https?:\/\//iu.test(address)) throw new ExternalOpenError("AddressNotAllowed")
    window.open(address, "_blank", "noopener,noreferrer")
  }

  async pickAssetFile(_imagesOnly: boolean): Promise<string | null> {
    return null
  }

  async importAsset(
    _vaultPath: string,
    _notePath: string,
    _sourcePath: string,
  ): Promise<ImportedAsset | null> {
    return null
  }

  async importFiles(_targetDir: string | null, _sources: string[]): Promise<ImportFilesResult> {
    return { imported: [], skipped: [] }
  }

  async importAssetBytes(
    _vaultPath: string,
    _notePath: string,
    _bytes: Uint8Array,
    _suggestedExt: string,
  ): Promise<ImportedAsset | null> {
    return null
  }

  async toAssetUrl(absPath: string): Promise<string> {
    return absPath
  }

  async exportTextFile(contents: string, defaultName: string): Promise<string | null> {
    const blob = new Blob([contents], { type: "application/json" })
    const url = URL.createObjectURL(blob)
    const a = document.createElement("a")
    a.href = url
    a.download = defaultName
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    return null
  }

  async importTextFile(): Promise<string | null> {
    return new Promise((resolve) => {
      const input = document.createElement("input")
      input.type = "file"
      input.accept = "application/json,.json"
      input.onchange = async () => {
        const file = input.files?.[0]
        resolve(file ? await file.text() : null)
      }
      input.click()
    })
  }

  async readGlobalRaw(file: string): Promise<string | null> {
    requireMetadataName(isAppDataName(file))
    return withWebStorage(() => metadataStorage.readGlobal(file))
  }

  async writeGlobalRaw(file: string, contents: string): Promise<void> {
    requireMetadataName(isAppDataName(file))
    withWebStorage(() => metadataStorage.writeGlobal(file, contents))
  }

  async compareWriteGlobalRaw(
    file: string,
    expected: string | null,
    contents: string,
  ): Promise<boolean> {
    requireMetadataName(isAppDataName(file))
    return withWebStorage(() => {
      if (metadataStorage.readGlobal(file) !== expected) return false
      metadataStorage.writeGlobal(file, contents)
      return true
    })
  }

  async compareWriteWorkspaceConfig(expected: string | null, contents: string): Promise<boolean> {
    return withWebStorage(() => {
      if (metadataStorage.readVault("workspace.json") !== expected) return false
      metadataStorage.writeVault("workspace.json", contents)
      return true
    })
  }

  async loadIconsFavorites(_expectedGeneration: number): Promise<IconsFavorites> {
    return withWebStorage(() => metadataStorage.loadIconsFavorites(WEB_VAULT))
  }

  async setVaultIcon(id: string, icon: string, _expectedGeneration: number): Promise<void> {
    withWebStorage(() => {
      const current = metadataStorage.loadIconsFavorites(WEB_VAULT)
      metadataStorage.saveIconsFavorites({ ...current, icons: { ...current.icons, [id]: icon } })
    })
  }

  async setVaultFavorite(
    id: string,
    favorited: boolean,
    _expectedGeneration: number,
  ): Promise<void> {
    withWebStorage(() => {
      const current = metadataStorage.loadIconsFavorites(WEB_VAULT)
      const favorites = new Set(current.favorites)
      if (favorited) favorites.add(id)
      else favorites.delete(id)
      metadataStorage.saveIconsFavorites({ ...current, favorites: [...favorites] })
    })
  }

  async writeVaultSession(contents: string, _expectedGeneration: number | null): Promise<void> {
    withWebStorage(() => {
      metadataStorage.loadIconsFavorites(WEB_VAULT)
      metadataStorage.writeVault("session.json", contents)
    })
  }

  async readVaultRaw(rel: string): Promise<string | null> {
    requireMetadataName(isVaultMetaName(rel))
    return withWebStorage(() => metadataStorage.readVault(rel))
  }

  async writeVaultRaw(rel: string, contents: string): Promise<void> {
    requireMetadataName(isVaultMetaName(rel))
    withWebStorage(() => metadataStorage.writeVault(rel, contents))
  }

  async deleteVaultMeta(rel: string, _expectedGeneration: number): Promise<void> {
    requireMetadataName(isVaultMetaName(rel))
    withWebStorage(() => metadataStorage.deleteVault(rel))
  }

  async storeAiCredential(credentialId: string, secret: string): Promise<void> {
    withWebStorage(() => metadataStorage.storeCredential(credentialId, secret))
  }

  async deleteUnreferencedAiCredential(_credentialId: string): Promise<boolean> {
    return false
  }

  async deleteAiCredential(credentialId: string): Promise<void> {
    withWebStorage(() => metadataStorage.deleteCredential(credentialId))
  }

  async inspectAiCredential(credentialId: string): Promise<CredentialInfo> {
    return withWebStorage(() => metadataStorage.inspectCredential(credentialId))
  }
}
