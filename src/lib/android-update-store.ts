// What the Android app knows about an update. Kept outside the settings screen: a download goes on
// when the screen is closed, and the check at start fills it before the screen is ever opened.
import { create } from "zustand"
import { AndroidUpdateError } from "./android-updater"
import {
  checkForAppUpdate,
  UpdateFlushError,
  type AvailableAppUpdate,
  type UpdateChannelPref,
  type UpdateInstallProgress,
} from "./app-updater"

export type AndroidUpdateState =
  | { phase: "idle" | "checking" | "current" | "available" | "error" }
  | { phase: "metered" | "permission" | "flushError" }
  | { phase: "installError"; code: string }
  | UpdateInstallProgress

const BUSY = ["checking", "downloading", "installing", "confirming", "restarting"]

export const isAndroidUpdateBusy = (state: AndroidUpdateState) => BUSY.includes(state.phase)

interface AndroidUpdateStore {
  update: AvailableAppUpdate | null
  /** The channel `update` belongs to. */
  channel: UpdateChannelPref | null
  state: AndroidUpdateState
  check: (
    channel: UpdateChannelPref,
    timeoutMs?: number,
  ) => Promise<"found" | "none" | "failed" | "skipped">
  install: (allowMobileData: boolean) => Promise<void>
  cancel: () => Promise<void>
  reset: () => void
}

/** Raised by `reset`: an answer asked for before it belongs to nobody. */
let generation = 0

function stateAfter(error: unknown): AndroidUpdateState {
  if (error instanceof UpdateFlushError) return { phase: "flushError" }
  const code = error instanceof AndroidUpdateError ? error.code : "failed"
  if (code === "metered_network") return { phase: "metered" }
  if (code === "permission_needed") return { phase: "permission" }
  if (code === "cancelled") return { phase: "available" }
  return { phase: "installError", code }
}

export const useAndroidUpdateStore = create<AndroidUpdateStore>((set, get) => ({
  update: null,
  channel: null,
  state: { phase: "idle" },
  check: async (channel, timeoutMs) => {
    if (isAndroidUpdateBusy(get().state)) return "skipped"
    const asked = ++generation
    set({ state: { phase: "checking" } })
    try {
      const update = await checkForAppUpdate(channel, timeoutMs)
      if (asked !== generation) return "skipped"
      set({ update, channel, state: { phase: update ? "available" : "current" } })
      return update ? "found" : "none"
    } catch {
      if (asked !== generation) return "skipped"
      set({ update: null, channel: null, state: { phase: "error" } })
      return "failed"
    }
  },
  install: async (allowMobileData) => {
    const { update, state } = get()
    if (!update || isAndroidUpdateBusy(state)) return
    set({ state: { phase: "downloading", percent: null } })
    try {
      await update.install((progress) => set({ state: progress }), { allowMobileData })
    } catch (error) {
      set({ state: stateAfter(error) })
    }
  },
  cancel: async () => {
    await get().update?.cancel?.()
  },
  reset: () => {
    generation += 1
    set({ update: null, channel: null, state: { phase: "idle" } })
  },
}))
