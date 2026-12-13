// @vitest-environment happy-dom
import { act, cleanup, renderHook } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { OPEN_SETTINGS_REQUEST_EVENT } from "../settings-navigation"
import { useOverlaysStore } from "../use-overlays-store"
import { useOpenWorkspaceSettings } from "./use-open-workspace-settings"

const events = vi.hoisted(() => ({
  emit: vi.fn(async () => {}),
  listeners: new Map<string, (event: { payload: unknown }) => void>(),
}))

vi.mock("@tauri-apps/api/event", () => ({
  emit: events.emit,
  listen: async (name: string, handler: (event: { payload: unknown }) => void) => {
    events.listeners.set(name, handler)
    return () => events.listeners.delete(name)
  },
}))

afterEach(() => {
  cleanup()
  useOverlaysStore.getState().reset()
  Reflect.deleteProperty(window, "__TAURI_INTERNALS__")
  window.history.replaceState(null, "", "/")
  vi.clearAllMocks()
})

function desktop() {
  Object.defineProperty(window, "__TAURI_INTERNALS__", { value: {}, configurable: true })
}

const ai = { section: "modules", moduleId: "ai" } as const

it("opens the browser Settings overlay at the requested section and module", () => {
  renderHook(() => useOpenWorkspaceSettings("main", true))
  window.dispatchEvent(new CustomEvent(OPEN_SETTINGS_REQUEST_EVENT, { detail: ai }))
  expect(useOverlaysStore.getState()).toMatchObject({ settingsOpen: true, settingsTarget: ai })
})

it("hands requests from detached notes to the native main window", () => {
  desktop()
  const { result } = renderHook(() => useOpenWorkspaceSettings("note-test", true))
  result.current(ai)
  expect(events.emit).toHaveBeenCalledWith("amby:request-main-settings", ai)
  expect(useOverlaysStore.getState().settingsOpen).toBe(false)
})

it("consumes the initial request on a recreated main window and handles later requests", async () => {
  desktop()
  const search = new URLSearchParams({ settingsTarget: JSON.stringify(ai) })
  window.history.replaceState(null, "", "/?" + search)
  const { unmount } = renderHook(() => useOpenWorkspaceSettings("main", true))
  await act(async () => {})
  expect(useOverlaysStore.getState()).toMatchObject({ settingsOpen: true, settingsTarget: ai })
  expect(window.location.search).toBe("")
  events.listeners.get("amby:open-main-settings")?.({ payload: { section: "sync" } })
  expect(useOverlaysStore.getState().settingsTarget).toEqual({ section: "sync" })
  unmount()
  expect(events.listeners.size).toBe(0)
})
