import { create } from "zustand"
import type { ChooserOption, CreateChoice } from "./chooser-options"
import type { PanelId } from "../panel-registry"
import { usePanelSectionsStore } from "../panels/panel-sections-store"
import { workshopPlacement } from "./creative-placement-store"
import type { WorksSection } from "./workshop/workshop-model"

export const OVERVIEW_SECTION = "overview"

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
  setChooserOptions: (chooserOptions) =>
    set((state) => {
      if (
        state.chooserOptions.length === chooserOptions.length &&
        state.chooserOptions.every(
          (entry, index) =>
            entry.value === chooserOptions[index].value &&
            entry.title === chooserOptions[index].title &&
            entry.hint === chooserOptions[index].hint &&
            entry.group === chooserOptions[index].group &&
            entry.icon === chooserOptions[index].icon,
        )
      ) {
        return state
      }
      return { chooserOptions }
    }),
  choiceRequest: null,
  requestChoice: (choiceRequest) => set({ choiceRequest }),
  clearChoiceRequest: () => set({ choiceRequest: null }),
  requestPage: (storyId) =>
    set((state) => ({ pageRequest: { storyId, id: (state.pageRequest?.id ?? 0) + 1 } })),
  showSection: (projectId, sectionId) =>
    set((state) => ({ sectionByProject: { ...state.sectionByProject, [projectId]: sectionId } })),
  toggleCollapsed: (key) =>
    set((state) => ({ collapsed: { ...state.collapsed, [key]: !state.collapsed[key] } })),
}))

/**
 * Shows the workshop where it lives: its own panel in the dock, or the file panel in its workshop
 * view when the workshop is a button of that panel. The workshop is never part of the tree.
 */
export function showWorkshopSection(activatePanelAnywhere: (panelId: PanelId) => void) {
  if (workshopPlacement() === "dock") {
    activatePanelAnywhere("creativeTree")
    return
  }
  activatePanelAnywhere("files")
  usePanelSectionsStore.getState().revealWorkshop()
}
