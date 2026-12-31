import { logger } from "../logger"
import { getAdapter } from "./adapter-instance"

export type { NoteTemplate } from "./note-modules-port"
export const listNoteTemplates = () => getAdapter().listNoteTemplates()
export const readNoteTemplate = (template: string, title: string) =>
  getAdapter().readNoteTemplate(template, title)
export const createNoteFromTemplate = (parentPath: string, name: string, template: string) => {
  logger.info("storage.create_note_from_template", { parentPath, name })
  return getAdapter().createNoteFromTemplate(parentPath, name, template)
}
export const openDailyNote = () => getAdapter().openDailyNote()
export const createNoteTemplate = (name: string) => {
  logger.info("storage.create_note_template", { name })
  return getAdapter().createNoteTemplate(name)
}
