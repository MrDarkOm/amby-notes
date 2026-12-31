import { create } from "zustand"

interface WebTabStoreState {
  /** Opens a web tab at `address` while the built-in browser module is active in this window. */
  openWebPage: ((address: string) => void) | null
  setOpenWebPage: (openWebPage: ((address: string) => void) | null) => void
}

export const useWebTabStore = create<WebTabStoreState>((set) => ({
  openWebPage: null,
  setOpenWebPage: (openWebPage) => set({ openWebPage }),
}))
