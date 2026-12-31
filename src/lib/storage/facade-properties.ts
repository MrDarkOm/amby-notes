import { type StorageError } from "../bindings"
import { commands } from "./ordered-commands"
import { unwrapCommand, type Result } from "./ipc-result"
import { logger } from "../logger"
import type {
  CustomProperty,
  FileMetadata,
  LinkGraph,
  NoteProperties,
  VaultTagEntry,
} from "./types"
import { isTauri, getAdapter, notesRepository } from "./adapter-instance"

export const getNoteMetadata = (vaultPath: string, noteId: string): Promise<FileMetadata> =>
  notesRepository.getNoteMetadata(vaultPath, noteId)
export const getNoteProperties = (vaultPath: string, noteId: string): Promise<NoteProperties> =>
  notesRepository.getNoteProperties(vaultPath, noteId)
export const setNotePagesFlag = (
  vaultPath: string,
  noteId: string,
  flag: boolean | null,
): Promise<void> => getAdapter().setNotePagesFlag(vaultPath, noteId, flag)
export const upsertCustomProperty = (
  vaultPath: string,
  noteId: string,
  property: CustomProperty,
): Promise<CustomProperty> => {
  logger.info("storage.upsert_custom_property", {
    noteId,
    propertyId: property.id,
    name: property.name,
    propertyType: property.propertyType,
  })
  return notesRepository.upsertCustomProperty(vaultPath, noteId, property)
}
// Commands of the new format of the properties, by the name of the property (docs/sync-plan.md,
// З60). They exist in the desktop application only; the browser keeps the old contract below.
const byName = <T>(command: () => Promise<Result<T, StorageError>>): Promise<T> => {
  if (!isTauri()) return Promise.reject(new Error("Properties by name need the desktop app"))
  return unwrapCommand<T>(command())
}
export const createProperty = (
  vaultPath: string,
  noteId: string,
  property: Pick<CustomProperty, "name" | "icon" | "propertyType" | "settings" | "value">,
): Promise<string> => {
  void vaultPath
  return byName(() =>
    commands.createNoteProperty(
      noteId,
      property.name,
      property.icon,
      property.propertyType,
      property.settings,
      property.value,
    ),
  )
}
export const setPropertyAppearance = (
  vaultPath: string,
  noteId: string,
  name: string,
  icon: string,
  settings: string,
): Promise<void> => {
  void vaultPath
  return byName(() => commands.setNotePropertyAppearance(noteId, name, icon, settings)).then(
    () => undefined,
  )
}
export const setPropertyIcon = (
  vaultPath: string,
  noteId: string,
  name: string,
  icon: string,
): Promise<void> => {
  void vaultPath
  return byName(() => commands.setNotePropertyAppearance(noteId, name, icon, null)).then(
    () => undefined,
  )
}
export const setPropertySettings = (
  vaultPath: string,
  noteId: string,
  name: string,
  settings: string,
): Promise<void> => {
  void vaultPath
  return byName(() => commands.setNotePropertyAppearance(noteId, name, null, settings)).then(
    () => undefined,
  )
}
export const renameProperty = (
  vaultPath: string,
  noteId: string,
  name: string,
  newName: string,
): Promise<void> => {
  void vaultPath
  return byName(() => commands.renameNoteProperty(noteId, name, newName)).then(() => undefined)
}
export const changePropertyType = (
  vaultPath: string,
  noteId: string,
  name: string,
  propertyType: string,
): Promise<void> => {
  void vaultPath
  return byName(() => commands.changeNotePropertyType(noteId, name, propertyType)).then(
    () => undefined,
  )
}
export const setPropertyValue = (
  vaultPath: string,
  noteId: string,
  name: string,
  value: string,
): Promise<void> => {
  void vaultPath
  return byName(() => commands.setNotePropertyValue(noteId, name, value)).then(() => undefined)
}
export const setPropertyList = (
  vaultPath: string,
  noteId: string,
  name: string,
  items: string[],
): Promise<void> => {
  void vaultPath
  return byName(() => commands.setNotePropertyList(noteId, name, items)).then(() => undefined)
}
export const reorderProperties = (
  vaultPath: string,
  noteId: string,
  names: string[],
): Promise<void> => {
  void vaultPath
  return byName(() => commands.reorderNoteProperties(noteId, names)).then(() => undefined)
}
export const deletePropertyByName = (
  vaultPath: string,
  noteId: string,
  name: string,
): Promise<void> => {
  void vaultPath
  return byName(() => commands.deleteNoteProperty(noteId, name)).then(() => undefined)
}
export const deleteCustomProperty = (
  vaultPath: string,
  noteId: string,
  propertyId: string,
): Promise<void> => {
  logger.info("storage.delete_custom_property", { noteId, propertyId })
  return notesRepository.deleteCustomProperty(vaultPath, noteId, propertyId)
}
export const reorderCustomProperties = (
  vaultPath: string,
  noteId: string,
  propertyIds: string[],
): Promise<void> => {
  logger.info("storage.reorder_custom_properties", { noteId, count: propertyIds.length })
  return notesRepository.reorderCustomProperties(vaultPath, noteId, propertyIds)
}
export const backupCustomProperties = (vaultPath: string, noteId: string): Promise<string> =>
  notesRepository.backupCustomProperties(vaultPath, noteId)
export const getLinkGraph = (vaultPath: string): Promise<LinkGraph> =>
  notesRepository.getLinkGraph(vaultPath)
export const listTags = (vaultPath: string): Promise<VaultTagEntry[]> =>
  notesRepository.listTags(vaultPath)
