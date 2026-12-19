import { create } from "zustand"
import type { ReactNode } from "react"
import type { PageMenuGroup } from "../page-chrome/page-chrome-types"

/** What the visible primary editor publishes for the mobile shell chrome (islands, Menu sheet). */
export interface MobileChromeState {
  title: string | null
  crumbs: readonly { label: string; path: string; kind: "folder" | "note" }[]
  menuGroups: readonly PageMenuGroup[]
  canUndo: boolean
  canRedo: boolean
  undo: (() => void) | null
  redo: (() => void) | null
  notices: ReactNode
  publish: (next: Partial<Omit<MobileChromeState, "publish" | "reset">>) => void
  reset: () => void
}

const EMPTY = {
  title: null,
  crumbs: [],
  menuGroups: [],
  canUndo: false,
  canRedo: false,
  undo: null,
  redo: null,
  notices: null,
} as const

export const useMobileChromeStore = create<MobileChromeState>((set) => ({
  ...EMPTY,
  publish: (next) => set(next),
  reset: () => set(EMPTY),
}))
