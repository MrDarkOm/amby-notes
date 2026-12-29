import { create } from "zustand"

export type MobileSheetKind = "create" | "templates" | "menu" | "notices" | "help" | "vaults"

export type MobileSettingsSection =
  | "root"
  | "general"
  | "appearance"
  | "interface"
  | "editor"
  | "modules"
  | "plugins"
  | "sync"
  | "about"

/** Ephemeral UI state of the mobile shell (open sheet, expanded header path, tabs overview, settings). */
export interface MobileShellState {
  pathExpanded: boolean
  activeSheet: MobileSheetKind | null
  tabMenuKey: string | null
  tabsOverviewOpen: boolean
  newTabOpen: boolean
  settingsSection: MobileSettingsSection | null
  setPathExpanded: (expanded: boolean) => void
  openSheet: (sheet: MobileSheetKind) => void
  closeSheet: () => void
  setTabMenuKey: (key: string | null) => void
  openTabsOverview: () => void
  closeTabsOverview: () => void
  openNewTab: () => void
  closeNewTab: () => void
  openSettings: (section?: MobileSettingsSection) => void
  closeSettings: () => void
  reset: () => void
}

const INITIAL = {
  pathExpanded: false,
  activeSheet: null as MobileSheetKind | null,
  tabMenuKey: null as string | null,
  tabsOverviewOpen: false,
  newTabOpen: false,
  settingsSection: null as MobileSettingsSection | null,
}

export const useMobileShellStore = create<MobileShellState>((set) => ({
  ...INITIAL,
  setPathExpanded: (pathExpanded) => set({ pathExpanded }),
  openSheet: (activeSheet) =>
    set({
      activeSheet,
      tabMenuKey: null,
      pathExpanded: false,
      tabsOverviewOpen: false,
    }),
  closeSheet: () => set({ activeSheet: null }),
  setTabMenuKey: (tabMenuKey) => set({ tabMenuKey }),
  openTabsOverview: () =>
    set({ tabsOverviewOpen: true, activeSheet: null, tabMenuKey: null, pathExpanded: false }),
  closeTabsOverview: () => set({ tabsOverviewOpen: false }),
  openNewTab: () =>
    set({ newTabOpen: true, tabsOverviewOpen: false, activeSheet: null, pathExpanded: false }),
  closeNewTab: () => set({ newTabOpen: false }),
  openSettings: (section = "root") =>
    set({
      settingsSection: section,
      activeSheet: null,
      tabMenuKey: null,
      pathExpanded: false,
      tabsOverviewOpen: false,
    }),
  closeSettings: () => set({ settingsSection: null }),
  reset: () => set(INITIAL),
}))
