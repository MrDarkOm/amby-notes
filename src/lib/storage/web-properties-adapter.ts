import { FILE_PREFIX } from "./web-tree"
import {
  removeWebFrontmatterProperty,
  upsertWebFrontmatterProperty,
  webNoteProperties,
} from "./web-frontmatter"
import type {
  CustomProperty,
  FileMetadata,
  LinkGraph,
  NoteOpenOutcome,
  NoteProperties,
  VaultTagEntry,
} from "./types"
import { webGet, webSet, webRemove } from "./web-adapter-store"
import { WebMutationsAdapter } from "./web-mutations-adapter"

/** Metadata, note properties, links and tags. */
export class WebPropertiesAdapter extends WebMutationsAdapter {
  async openNote(vaultPath: string, noteId: string): Promise<NoteOpenOutcome> {
    const [note, metadata, properties] = await Promise.all([
      this.readNote(vaultPath, noteId),
      this.getNoteMetadata(vaultPath, noteId),
      this.getNoteProperties(vaultPath, noteId),
    ])
    return { note, metadata, properties }
  }

  async getNoteMetadata(_vaultPath: string, noteId: string): Promise<FileMetadata> {
    const content = webGet(FILE_PREFIX + noteId) ?? ""
    return { word_count: content.split(/\s+/).filter(Boolean).length }
  }

  async getFileMetadata(path: string): Promise<FileMetadata> {
    const content = webGet(FILE_PREFIX + path) ?? ""
    return { word_count: content.split(/\s+/).filter(Boolean).length }
  }

  async setNotePagesFlag(_vaultPath: string, noteId: string, flag: boolean | null): Promise<void> {
    const source = webGet(FILE_PREFIX + noteId)
    if (source === null) throw new Error(`Note not found: ${noteId}`)
    const updated =
      flag === null
        ? removeWebFrontmatterProperty(source, "amby-pages")
        : upsertWebFrontmatterProperty(source, noteId, "amby-pages", String(flag), "checkbox")
    if (updated !== source) webSet(FILE_PREFIX + noteId, updated)
  }

  async getNoteProperties(_vaultPath: string, noteId: string): Promise<NoteProperties> {
    const result = webNoteProperties(webGet(FILE_PREFIX + noteId) ?? "")
    try {
      result.customProperties = JSON.parse(
        webGet(`amby:custom-properties:${noteId}`) ?? "[]",
      ) as CustomProperty[]
    } catch {
      result.customProperties = []
    }
    return result
  }

  async upsertCustomProperty(
    _vaultPath: string,
    noteId: string,
    property: CustomProperty,
  ): Promise<CustomProperty> {
    const current = (await this.getNoteProperties("", noteId)).customProperties
    const index = current.findIndex(
      (item) =>
        item.id === property.id ||
        (property.name && item.name.toLowerCase() === property.name.toLowerCase()),
    )
    const oldName =
      index >= 0 && current[index].name.toLowerCase() !== property.name.toLowerCase()
        ? current[index].name
        : null
    const saved = {
      ...property,
      id: property.id || (index >= 0 ? current[index].id : crypto.randomUUID()),
    }
    if (index >= 0) current[index] = saved
    else current.push(saved)
    webSet(`amby:custom-properties:${noteId}`, JSON.stringify(current))

    try {
      let source = webGet(FILE_PREFIX + noteId)
      if (source !== null) {
        if (oldName) {
          source = removeWebFrontmatterProperty(source, oldName)
        }
        const updated = upsertWebFrontmatterProperty(
          source,
          noteId,
          property.name,
          property.value,
          property.propertyType,
        )
        webSet(FILE_PREFIX + noteId, updated)
      }
    } catch {
      // Best-effort in web mock
    }

    return saved
  }

  async deleteCustomProperty(
    _vaultPath: string,
    noteId: string,
    propertyId: string,
  ): Promise<void> {
    const properties = (await this.getNoteProperties("", noteId)).customProperties
    const targetProp = properties.find(
      (p) => p.id === propertyId || p.name.toLowerCase() === propertyId.toLowerCase(),
    )
    const propertyName = targetProp?.name ?? propertyId
    const current = properties.filter(
      (property) =>
        property.id !== propertyId && property.name.toLowerCase() !== propertyId.toLowerCase(),
    )
    webSet(`amby:custom-properties:${noteId}`, JSON.stringify(current))

    try {
      const source = webGet(FILE_PREFIX + noteId)
      if (source !== null) {
        const updated = removeWebFrontmatterProperty(source, propertyName)
        webSet(FILE_PREFIX + noteId, updated)
      }
    } catch {
      // Best-effort in web mock
    }
  }

  async reorderCustomProperties(
    _vaultPath: string,
    noteId: string,
    propertyIds: string[],
  ): Promise<void> {
    const current = (await this.getNoteProperties("", noteId)).customProperties
    if (current.length !== propertyIds.length) {
      throw new Error("Property order must include every property exactly once")
    }
    const byId = new Map(current.map((property) => [property.id, property]))
    const reordered = propertyIds.map((id) => byId.get(id)).filter(Boolean) as CustomProperty[]
    if (reordered.length !== current.length || new Set(propertyIds).size !== propertyIds.length) {
      throw new Error("Property order contains an unknown or duplicate ID")
    }
    webSet(`amby:custom-properties:${noteId}`, JSON.stringify(reordered))
  }

  async backupCustomProperties(_vaultPath: string, noteId: string): Promise<string> {
    const properties = (await this.getNoteProperties("", noteId)).customProperties
    if (!properties.length) throw new Error("Note has no custom properties to back up")
    const backupKey = `amby:property-backup:${noteId}:${Date.now()}`
    webSet(backupKey, JSON.stringify(properties))
    webRemove(`amby:custom-properties:${noteId}`)
    return backupKey
  }

  async getLinkGraph(_vaultPath: string): Promise<LinkGraph> {
    return { nodes: [], edges: [] }
  }

  async listTags(_vaultPath: string): Promise<VaultTagEntry[]> {
    return []
  }
}
