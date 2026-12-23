import { create } from "zustand"

/** What a vault still loads after its notes can be opened. Each has a text in `backgroundLoads`. */
export type BackgroundLoad = "databases" | "links"

interface BackgroundLoadsState {
  /** Oldest first; the first one is named on the screen. */
  loads: { id: number; kind: BackgroundLoad }[]
  /** Adds a load; the returned function removes it. */
  start: (kind: BackgroundLoad) => () => void
}

let nextId = 0

export const useBackgroundLoadsStore = create<BackgroundLoadsState>((set) => ({
  loads: [],
  start: (kind) => {
    const id = ++nextId
    set((state) => ({ loads: [...state.loads, { id, kind }] }))
    return () => set((state) => ({ loads: state.loads.filter((load) => load.id !== id) }))
  },
}))

/** Names `work` in the notice of what is loading until it ends, however it ends. */
export async function trackBackgroundLoad<T>(kind: BackgroundLoad, work: Promise<T>): Promise<T> {
  const finish = useBackgroundLoadsStore.getState().start(kind)
  try {
    return await work
  } finally {
    finish()
  }
}
