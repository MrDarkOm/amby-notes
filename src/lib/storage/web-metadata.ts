import type { CredentialInfo, IconsFavorites } from "./types"

const GLOBAL_PREFIX = "amby:g:"
const VAULT_PREFIX = "amby:vmeta:"
const ICONS_FAVORITES = "icons-favorites.json"
const CREDENTIAL_PREFIX = "amby:cred:"

export class WebMetadataStorage {
  readGlobal(file: string) {
    return localStorage.getItem(GLOBAL_PREFIX + file)
  }
  writeGlobal(file: string, contents: string) {
    localStorage.setItem(GLOBAL_PREFIX + file, contents)
  }
  readVault(rel: string) {
    return localStorage.getItem(VAULT_PREFIX + rel)
  }
  writeVault(rel: string, contents: string) {
    localStorage.setItem(VAULT_PREFIX + rel, contents)
  }
  deleteVault(rel: string) {
    localStorage.removeItem(VAULT_PREFIX + rel)
  }
  loadIconsFavorites(vault: string): IconsFavorites {
    const current = this.readVault(ICONS_FAVORITES)
    if (current !== null) return JSON.parse(current) as IconsFavorites

    const raw = this.readVault("session.json")
    const session = raw
      ? (JSON.parse(raw.replace(/^\uFEFF/u, "")) as Partial<IconsFavorites>)
      : null
    if (session === null) {
      const icons = JSON.parse(
        localStorage.getItem("amby:icons") ?? "{}",
      ) as IconsFavorites["icons"]
      const favorites = JSON.parse(
        localStorage.getItem(`amby:favorites:${vault}`) ?? "[]",
      ) as string[]
      const metadata = { icons, favorites }
      if (Object.keys(icons).length || favorites.length) this.saveIconsFavorites(metadata)
      return metadata
    }
    const { icons = {}, favorites = [], ...rest } = session
    const metadata = { icons, favorites }
    if (raw && (session.icons !== undefined || session.favorites !== undefined)) {
      const backup = "migrations/icons-favorites-v1/backup.json"
      if (this.readVault(backup) === null) this.writeVault(backup, raw)
      this.saveIconsFavorites(metadata)
      this.writeVault("session.json", JSON.stringify(rest))
    }
    return metadata
  }
  remapIconsFavorites(
    vault: string,
    from: string,
    to: string,
    changes: readonly {
      oldPath: string
      newPath: string
    }[],
  ) {
    const current = this.loadIconsFavorites(vault)
    const paths = new Map(changes.map(({ oldPath, newPath }) => [oldPath, newPath]))
    const remap = (id: string) => {
      if (!id.startsWith("folder:")) return paths.get(id) ?? id
      const path = id.slice(7)
      return path === from || path.startsWith(`${from}/`)
        ? `folder:${to}${path.slice(from.length)}`
        : id
    }
    const icons = Object.fromEntries(
      Object.entries(current.icons).map(([id, icon]) => [remap(id), icon]),
    )
    const favorites = [...new Set(current.favorites.map(remap))]
    if (JSON.stringify({ icons, favorites }) !== JSON.stringify(current)) {
      this.saveIconsFavorites({ icons, favorites })
    }
  }
  saveIconsFavorites(metadata: IconsFavorites) {
    this.writeVault(ICONS_FAVORITES, JSON.stringify(metadata))
  }
  storeCredential(id: string, secret: string) {
    localStorage.setItem(CREDENTIAL_PREFIX + id, secret)
  }
  deleteCredential(id: string) {
    localStorage.removeItem(CREDENTIAL_PREFIX + id)
  }
  inspectCredential(id: string): CredentialInfo {
    const secret = localStorage.getItem(CREDENTIAL_PREFIX + id)
    if (secret === null) return { exists: false, masked: null }
    const trimmed = secret.trim()
    if (trimmed.length === 0) return { exists: true, masked: "" }
    if (trimmed.length <= 8) return { exists: true, masked: "••••••••" }
    return { exists: true, masked: `${trimmed.slice(0, 3)}••••${trimmed.slice(-4)}` }
  }
}
