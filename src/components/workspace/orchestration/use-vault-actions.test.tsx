// @vitest-environment happy-dom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
const native = vi.hoisted(() => ({
  listener: null as null | ((event: { payload: { path: string } }) => void),
  stop: vi.fn(),
  label: "main",
}))
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (_event, listener) => {
    native.listener = listener
    return native.stop
  }),
}))
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({
    label: native.label,
    show: vi.fn(async () => {}),
    setFocus: vi.fn(async () => {}),
  }),
}))
vi.mock("@/lib/storage", () => ({ isTauri: () => true, openVault: vi.fn() }))
import { openVault } from "@/lib/storage"
import { useVaultActions } from "./use-vault-actions"
import { useOverlaysStore } from "../use-overlays-store"
import { useVaultStore } from "../use-vault-store"
beforeEach(() => {
  vi.clearAllMocks()
  native.listener = null
  native.label = "main"
  useVaultStore.setState({ vaults: [] })
})
afterEach(cleanup)
it("opens a picked folder through the normal loader", async () => {
  vi.mocked(openVault).mockResolvedValue("/picked")
  const loadVault = vi.fn(async () => {})
  const { result } = renderHook(() =>
    useVaultActions({ loadVault, setVaults: vi.fn(), vault: null, vaults: [] }),
  )
  await act(() => result.current.handleOpenVault())
  expect(loadVault).toHaveBeenCalledWith("/picked")
})

it.each([false, true])(
  "loads a restored vault (known: %s) and disposes its listener",
  async (known) => {
    const loadVault = vi.fn(async () => {})
    useVaultStore.setState({
      vaults: known ? [{ id: "restored", name: "Restored", path: "/verified-restored/vault" }] : [],
    })
    const view = renderHook(() =>
      useVaultActions({
        loadVault,
        setVaults: vi.fn(),
        vault: "/old",
        vaults: useVaultStore.getState().vaults,
      }),
    )
    await waitFor(() => expect(native.listener).not.toBeNull())
    act(() => native.listener!({ payload: { path: "/verified-restored/vault" } }))
    await waitFor(() => expect(loadVault).toHaveBeenCalledWith("/verified-restored/vault"))
    view.unmount()
    expect(native.stop).toHaveBeenCalledTimes(1)
  },
)

it("offers the vault manager instead of reopening the private Android vault", async () => {
  vi.stubGlobal("navigator", { userAgent: "Android" })
  try {
    const loadVault = vi.fn(async () => {})
    const { result } = renderHook(() =>
      useVaultActions({ loadVault, setVaults: vi.fn(), vault: "/active", vaults: [] }),
    )
    await act(() => result.current.handleOpenVault())
    expect(useOverlaysStore.getState().vaultManagerOpen).toBe(true)
    expect(openVault).not.toHaveBeenCalled()
    expect(loadVault).not.toHaveBeenCalled()
  } finally {
    vi.unstubAllGlobals()
    useOverlaysStore.getState().reset()
  }
})
