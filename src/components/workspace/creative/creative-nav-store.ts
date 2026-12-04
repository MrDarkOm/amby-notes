import { create } from "zustand"
import type { ChooserOption, CreateChoice } from "./chooser-options"
import { usePanelSectionsStore } from "../panels/panel-sections-store"
import type { WorksSection } from "./workshop/workshop-model"

export const OVERVIEW_SECTION = "overview"

const SECTION_OPEN_STORAGE_KEY = "amby:workshop-section-open"

function readSectionOpen(): boolean {
  try {
    return localStorage.getItem(SECTION_OPEN_STORAGE_KEY) !== "false"
  } catch {
    return true
  }
}

function writeSectionOpen(open: boolean) {
  try {
    localStorage.setItem(SECTION_OPEN_STORAGE_KEY, String(open))
  } catch {
    // Remembering the fold is a convenience only.
  }
}

interface PageRequest {
  /** The story the page is asked for in, or `null` to let the dialog choose. */
  storyId: string | null
  /** Changes with every request, so asking twice for the same story opens it twice. */
  id: number
}

interface EntityRequest {
  /** The world category (`workshop-model` tab key) a page is asked for in. */
  categoryKey: string
  id: number
}

interface CreativeNavState {
  /** The section each project's page shows: `overview` or a section id. */
  sectionByProject: Record<string, string>
  revealedWorkshop: { vault: string; folderId: string } | null
  /** Folded nodes of the sidebar, by project ID or `story:`/`page:` key. */
  collapsed: Record<string, boolean>
  showSection: (projectId: string, sectionId: string) => void
  toggleCollapsed: (key: string) => void
  /** Which folding parts of the works tab are unfolded: text, anchors, notes. */
  worksOpen: Record<WorksSection, boolean>
  setWorksOpen: (open: Record<WorksSection, boolean>) => void
  toggleWorksSection: (section: WorksSection) => void
  /** The story chosen in the works list: `"all"` is every story of the scope, `null` none yet. */
  storyFilter: string | null
  setStoryFilter: (storyId: string | null) => void
  /** The universe chosen on the card below the lists; `null` is the standalone stories. */
  universeFilter: string | null
  setUniverseFilter: (universeId: string | null) => void
  /**
   * A story just put into the universe chosen: the lists have not read its card yet, so it must not
   * be taken for one that the scope does not hold. Cleared once the scope lists it.
   */
  freshStoryId: string | null
  setFreshStoryId: (storyId: string | null) => void
  /** The story the lists show now (set by the panel's body), for the "Create" menu. */
  shownStoryId: string | null
  setShownStoryId: (storyId: string | null) => void
  /** The one search above the tabs: it looks through every list at once. Not remembered. */
  search: string
  setSearch: (search: string) => void
  /** The story desk's chapters as a list or as a board of cards (session state). */
  chaptersView: "list" | "cards"
  setChaptersView: (view: "list" | "cards") => void
  /** Bumped after a write so the lists read the databases again. */
  dataNonce: number
  bumpData: () => void
  pageRequest: PageRequest | null
  requestPage: (storyId: string | null) => void
  /** A page of a world category asked for from outside the lists (the "Create" button). */
  entityRequest: EntityRequest | null
  requestEntity: (categoryKey: string) => void
  /** A project to create, asked for from outside the panel (the empty tab); the panel clears it. */
  createRequest: "story" | "universe" | "chooser" | null
  requestCreate: (kind: "story" | "universe" | "chooser") => void
  clearCreateRequest: () => void
  /** Workshop creation options published by the mounted CreativePanel for global Create surfaces. */
  chooserOptions: ChooserOption[]
  setChooserOptions: (options: ChooserOption[]) => void
  choiceRequest: CreateChoice | null
  requestChoice: (choice: CreateChoice) => void
  clearChoiceRequest: () => void
  /** Whether the workshop section of the file panel is unfolded; remembered on this device. */
  sectionOpen: boolean
  setSectionOpen: (open: boolean) => void
  /** Bumped to unfold the workshop section and bring it into view (from a page or the editor). */
  revealSectionId: number
  revealSection: () => void
}

export const useCreativeNavStore = create<CreativeNavState>((set) => ({
  sectionByProject: {},
  revealedWorkshop: null,
  collapsed: {},
  worksOpen: { text: true, anchors: false, notes: false },
  setWorksOpen: (worksOpen) => set({ worksOpen }),
  toggleWorksSection: (section) =>
    set((state) => ({ worksOpen: { ...state.worksOpen, [section]: !state.worksOpen[section] } })),
  storyFilter: null,
  setStoryFilter: (storyFilter) => set({ storyFilter }),
  universeFilter: null,
  setUniverseFilter: (universeFilter) => set({ universeFilter }),
  freshStoryId: null,
  setFreshStoryId: (freshStoryId) => set({ freshStoryId }),
  shownStoryId: null,
  setShownStoryId: (shownStoryId) => set({ shownStoryId }),
  search: "",
  setSearch: (search) => set({ search }),
  chaptersView: "list",
  setChaptersView: (chaptersView) => set({ chaptersView }),
  dataNonce: 0,
  bumpData: () => set((state) => ({ dataNonce: state.dataNonce + 1 })),
  pageRequest: null,
  entityRequest: null,
  requestEntity: (categoryKey) =>
    set((state) => ({
      entityRequest: { categoryKey, id: (state.entityRequest?.id ?? 0) + 1 },
    })),
  createRequest: null,
  requestCreate: (createRequest) => set({ createRequest }),
  clearCreateRequest: () => set({ createRequest: null }),
  chooserOptions: [],
  setChooserOptions: (chooserOptions) => set({ chooserOptions }),
  choiceRequest: null,
  requestChoice: (choiceRequest) => set({ choiceRequest }),
  clearChoiceRequest: () => set({ choiceRequest: null }),
  sectionOpen: readSectionOpen(),
  setSectionOpen: (sectionOpen) => {
    writeSectionOpen(sectionOpen)
    set({ sectionOpen })
  },
  revealSectionId: 0,
  revealSection: () => {
    writeSectionOpen(true)
    set((state) => ({ sectionOpen: true, revealSectionId: state.revealSectionId + 1 }))
  },
  requestPage: (storyId) =>
    set((state) => ({ pageRequest: { storyId, id: (state.pageRequest?.id ?? 0) + 1 } })),
  showSection: (projectId, sectionId) =>
    set((state) => ({ sectionByProject: { ...state.sectionByProject, [projectId]: sectionId } })),
  toggleCollapsed: (key) =>
    set((state) => ({ collapsed: { ...state.collapsed, [key]: !state.collapsed[key] } })),
}))

/**
 * Shows the workshop's section: the file panel, wherever it is docked, with the section unfolded
 * and scrolled into view. The workshop has no panel of its own.
 */
export function showWorkshopSection(activatePanelAnywhere: (panelId: "files") => void) {
  activatePanelAnywhere("files")
  // A section hidden in the panel's settings, or behind the bookmarks, is shown again: it was asked for.
  usePanelSectionsStore.getState().revealWorkshop()
  useCreativeNavStore.getState().revealSection()
}
