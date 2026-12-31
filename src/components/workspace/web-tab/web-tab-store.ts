import { create } from "zustand"

interface WebTabStoreState {
  /** Opens a new empty web tab when the built-in browser module is active in this window. */
  openWebPage: (() => void) | null
  setOpenWebPage: (openWebPage: (() => void) | null) => void
}

export const useWebTabStore = create<WebTabStoreState>((set) => ({
  openWebPage: null,
  setOpenWebPage: (openWebPage) => set({ openWebPage }),
}))
