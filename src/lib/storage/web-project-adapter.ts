import {
  ProjectOperationError,
  type NoteReference,
  type NotebookCatalog,
  type WorkshopImportRequest,
  type WorkshopImportResult,
  type TextPageStat,
  type ProjectCatalog,
} from "./project-types"
import { refuseProject } from "./web-refusals"
import { WebDatabaseAdapter } from "./web-database-adapter"

/** Workshops: the browser lists nothing and refuses to create. */
export class WebProjectAdapter extends WebDatabaseAdapter {
  // Workshops are files plus databases on disk; the browser fallback has neither.
  async listProjects(): Promise<ProjectCatalog> {
    return { vaultGeneration: 0, indexEpoch: "web", workshops: [], diagnostics: [] }
  }

  async refreshProjects(_expectedGeneration: number): Promise<ProjectCatalog> {
    return this.listProjects()
  }

  readonly initWorkshop = refuseProject("Workshop creation requires the desktop runtime")
  readonly resolveWorkshopFolder = refuseProject("Workshop folders require the desktop runtime")
  readonly completeWorkshop = refuseProject("Workshop completion requires the desktop runtime")
  readonly createStory = refuseProject("Story creation requires the desktop runtime")
  readonly createWorkshopSection = refuseProject(
    "Workshop section creation requires the desktop runtime",
  )
  readonly updateWorkshop = refuseProject("Workshop update requires the desktop runtime")
  readonly removeWorkshopSection = refuseProject(
    "Workshop section removal requires the desktop runtime",
  )
  readonly reorderWorkshopSections = refuseProject(
    "Workshop section reordering requires the desktop runtime",
  )
  readonly updateTextLevels = refuseProject("Updating text levels requires the desktop runtime")
  readonly addTextStatus = refuseProject("Adding text status requires the desktop runtime")
  readonly previewStoryRestore = refuseProject("Restoring a story requires the desktop runtime")
  readonly restoreStoryFile = refuseProject("Restoring a story requires the desktop runtime")
  readonly addStoryLinks = refuseProject("Linking a section requires the desktop runtime")
  readonly getDossierTemplate = refuseProject("Dossier templates require the desktop runtime")
  readonly updateDossierTemplate = refuseProject("Dossier templates require the desktop runtime")
  readonly ensurePlotLinks = refuseProject("Linking anchors and arcs requires the desktop runtime")
  readonly createWorkshopEntity = refuseProject(
    "Creating a world page requires the desktop runtime",
  )
  readonly createTextPage = refuseProject("Creating a page requires the desktop runtime")

  async listNoteReferences(_noteId: string): Promise<NoteReference[]> {
    return []
  }

  async listTextStats(_databaseId: string): Promise<TextPageStat[]> {
    return []
  }

  async workshopImport(_request: WorkshopImportRequest): Promise<WorkshopImportResult> {
    throw new ProjectOperationError("failed", "Workshop imports require the desktop runtime", {
      kind: "failed",
      code: "workshopImportDesktop",
      message: "Desktop runtime required",
    })
  }

  async listNotebooks(databaseId: string): Promise<NotebookCatalog> {
    return {
      databaseId,
      containerPath: "",
      rootItemCount: 0,
      notebooks: [],
      truncated: false,
    }
  }

  readonly moveTextPage = refuseProject("Moving a page requires the desktop runtime")
}
