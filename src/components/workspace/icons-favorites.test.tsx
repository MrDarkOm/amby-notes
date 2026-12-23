// @vitest-environment happy-dom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { useVaultData } from "./use-vault-data"
import { useVaultStore } from "./use-vault-store"
import { useViewStateStore } from "./use-view-state-store"

const { listeners, load, setIcon, setFavorite } = vi.hoisted(() => ({
  listeners: new Map<string, (event: { payload: number }) => void>(),
  load: vi.fn(),
  setIcon: vi.fn<(id: string, icon: string, generation: number) => Promise<void>>(async () => {}),
  setFavorite: vi.fn<(id: string, favorited: boolean, generation: number) => Promise<void>>(
    async () => {},
  ),
}))

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (name: string, handler: (event: { payload: number }) => void) => {
    listeners.set(name, handler)
    return () => listeners.delete(name)
  }),
  emit: vi.fn(async () => {}),
}))
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({ label: "main", onCloseRequested: async () => () => {} }),
}))
vi.mock("@/lib/storage", async (original) => ({
  ...(await original<typeof import("@/lib/storage")>()),
  isTauri: () => true,
  startVaultWatcher: vi.fn(async () => {}),
  stopVaultWatcher: vi.fn(async () => {}),
  loadIconsFavorites: load,
  setVaultIcon: setIcon,
  setVaultFavorite: setFavorite,
}))

beforeEach(() => {
  vi.clearAllMocks()
  useVaultStore.setState({ ...useVaultStore.getInitialState(), vault: "/v", backendGeneration: 7 })
  useViewStateStore.setState(useViewStateStore.getInitialState())
})
afterEach(cleanup)

it("hydrates from the vault sidecars and reloads after an external event", async () => {
  load.mockResolvedValue({ icons: { note: "🌿" }, favorites: ["note"] })
  renderHook(() => useVaultData())
  await waitFor(() => {
    expect(useViewStateStore.getState().iconOverrides).toEqual({ note: "🌿" })
    expect([...useViewStateStore.getState().favorites]).toEqual(["note"])
  })
  load.mockResolvedValue({ icons: { note: "🍂" }, favorites: ["other"] })
  act(() => listeners.get("amby:icons-favorites-changed")?.({ payload: 7 }))
  await waitFor(() => {
    expect(useViewStateStore.getState().iconOverrides).toEqual({ note: "🍂" })
    expect([...useViewStateStore.getState().favorites]).toEqual(["other"])
  })
})

it("sends individual icon and favorite edits to storage", async () => {
  useViewStateStore.getState().setIcon("note", "🌿")
  useViewStateStore.getState().toggleFavorite("note")
  useViewStateStore.getState().toggleFavorite("note")
  await waitFor(() => {
    expect(setIcon).toHaveBeenCalledWith("note", "🌿", 7)
    expect(setFavorite.mock.calls).toEqual([
      ["note", true, 7],
      ["note", false, 7],
    ])
  })
})

it("rereads icons and favorites after the app renames or moves an item", async () => {
  // Rust rewrites folder keys inside the rename itself; the watcher event is not guaranteed.
  load.mockResolvedValue({ icons: { "folder:/v/New": "🌿" }, favorites: ["note"] })
  useViewStateStore.setState({ iconOverrides: { "folder:/v/Old": "🌿" } })
  useViewStateStore.getState().applyMutation([], (path) => path.replace("/v/Old", "/v/New"))
  await waitFor(() => {
    expect(load).toHaveBeenCalledWith(7)
    expect(useViewStateStore.getState().iconOverrides).toEqual({ "folder:/v/New": "🌿" })
    expect([...useViewStateStore.getState().favorites]).toEqual(["note"])
  })
})

it("keeps the icons and favorites it holds when the vault says the same", async () => {
  load.mockImplementation(async () => ({ icons: { note: "🌿" }, favorites: ["note"] }))
  renderHook(() => useVaultData())
  await waitFor(() => expect(useViewStateStore.getState().iconOverrides).toEqual({ note: "🌿" }))
  const { iconOverrides, favorites } = useViewStateStore.getState()
  const calls = load.mock.calls.length
  act(() => listeners.get("amby:icons-favorites-changed")?.({ payload: 7 }))
  await waitFor(() => expect(load.mock.calls.length).toBeGreaterThan(calls))
  await act(async () => {})
  expect(useViewStateStore.getState().iconOverrides).toBe(iconOverrides)
  expect(useViewStateStore.getState().favorites).toBe(favorites)
})
