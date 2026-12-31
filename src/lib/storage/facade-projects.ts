import { logger, traceOperation } from "../logger"
import type {
  AddStoryLinksRequest,
  EnsurePlotLinksRequest,
  UpdateDossierTemplateRequest,
  AddTextStatusRequest,
  RestoreStoryFileRequest,
  CreateStoryRequest,
  CreateWorkshopEntityRequest,
  CompleteWorkshopRequest,
  InitWorkshopRequest,
  CreateWorkshopSectionRequest,
  CreateTextPageRequest,
  MoveTextPageRequest,
  RemoveWorkshopSectionRequest,
  ReorderWorkshopSectionsRequest,
  UpdateWorkshopRequest,
  UpdateTextLevelsRequest,
  WorkshopImportRequest,
} from "./project-types"
import { getAdapter } from "./adapter-instance"

export const listProjects = () => getAdapter().listProjects()
export const refreshProjects = (expectedGeneration: number) =>
  traceOperation("project.refresh", {}, () => getAdapter().refreshProjects(expectedGeneration))
export const initWorkshop = (request: InitWorkshopRequest) => {
  logger.info("storage.init_workshop", {
    path: request.path,
    operationId: request.operationId,
  })
  return getAdapter().initWorkshop(request)
}
export const resolveWorkshopFolder = (pickedPath: string) =>
  getAdapter().resolveWorkshopFolder(pickedPath)
export const completeWorkshop = (request: CompleteWorkshopRequest) => {
  logger.info("storage.complete_workshop", {
    workshopId: request.workshopId,
    operationId: request.operationId,
  })
  return getAdapter().completeWorkshop(request)
}
export const createStory = (request: CreateStoryRequest) => {
  logger.info("storage.create_story", {
    workshopId: request.workshopId,
    title: request.title,
    operationId: request.operationId,
  })
  return getAdapter().createStory(request)
}
export const createWorkshopSection = (request: CreateWorkshopSectionRequest) => {
  logger.info("storage.create_workshop_section", {
    workshopId: request.workshopId,
    name: request.name,
    role: request.role,
    operationId: request.operationId,
  })
  return getAdapter().createWorkshopSection(request)
}
export const updateWorkshop = (request: UpdateWorkshopRequest) => {
  logger.info("storage.update_workshop", {
    workshopId: request.workshopId,
    operationId: request.operationId,
  })
  return getAdapter().updateWorkshop(request)
}
export const removeWorkshopSection = (request: RemoveWorkshopSectionRequest) => {
  logger.info("storage.remove_workshop_section", {
    workshopId: request.workshopId,
    sectionId: request.sectionId,
    operationId: request.operationId,
  })
  return getAdapter().removeWorkshopSection(request)
}
export const reorderWorkshopSections = (request: ReorderWorkshopSectionsRequest) => {
  logger.info("storage.reorder_workshop_sections", {
    workshopId: request.workshopId,
    count: request.sectionIds.length,
    operationId: request.operationId,
  })
  return getAdapter().reorderWorkshopSections(request)
}
export const updateTextLevels = (request: UpdateTextLevelsRequest) => {
  logger.info("storage.update_text_levels", {
    storyId: request.storyId,
    count: request.levels.length,
    operationId: request.operationId,
  })
  return getAdapter().updateTextLevels(request)
}
export const addTextStatus = (request: AddTextStatusRequest) => {
  logger.info("storage.add_text_status", {
    storyId: request.storyId,
    operationId: request.operationId,
  })
  return getAdapter().addTextStatus(request)
}
export const previewStoryRestore = (expectedGeneration: number, folderPath: string) =>
  getAdapter().previewStoryRestore(expectedGeneration, folderPath)
export const restoreStoryFile = (request: RestoreStoryFileRequest) => {
  logger.info("storage.restore_story_file")
  return getAdapter().restoreStoryFile(request)
}
export const addStoryLinks = (request: AddStoryLinksRequest) => {
  logger.info("storage.add_story_links", {
    sectionId: request.sectionId,
    operationId: request.operationId,
  })
  return getAdapter().addStoryLinks(request)
}
export const ensurePlotLinks = (request: EnsurePlotLinksRequest) => {
  logger.info("storage.ensure_plot_links", {
    target: request.target,
    storyId: request.storyId ?? null,
    operationId: request.operationId,
  })
  return getAdapter().ensurePlotLinks(request)
}
export const getDossierTemplate = (databaseId: string) =>
  getAdapter().getDossierTemplate(databaseId)
export const updateDossierTemplate = (request: UpdateDossierTemplateRequest) => {
  logger.info("storage.update_dossier_template", {
    databaseId: request.databaseId,
    sections: request.dossier.sections.length,
  })
  return getAdapter().updateDossierTemplate(request)
}
export const createWorkshopEntity = (request: CreateWorkshopEntityRequest) => {
  logger.info("storage.create_workshop_entity", {
    sectionId: request.sectionId,
    linked: request.storyId != null,
    universe: request.universeId != null,
    notebook: (request.notebook?.length ?? 0) > 0,
  })
  return getAdapter().createWorkshopEntity(request)
}
export const createTextPage = (request: CreateTextPageRequest) => {
  logger.info("storage.create_text_page", {
    storyId: request.storyId,
    levelId: request.levelId,
    hasParent: Boolean(request.parentNoteId),
  })
  return getAdapter().createTextPage(request)
}
export const moveTextPage = (request: MoveTextPageRequest) => {
  logger.info("storage.move_text_page", {
    storyId: request.storyId,
    noteId: request.noteId,
    operationId: request.operationId,
  })
  return getAdapter().moveTextPage(request)
}
export const listNoteReferences = (noteId: string) => getAdapter().listNoteReferences(noteId)
export const listTextStats = (databaseId: string) => getAdapter().listTextStats(databaseId)
export const workshopImport = (request: WorkshopImportRequest) =>
  getAdapter().workshopImport(request)
export const listNotebooks = (databaseId: string) => getAdapter().listNotebooks(databaseId)
