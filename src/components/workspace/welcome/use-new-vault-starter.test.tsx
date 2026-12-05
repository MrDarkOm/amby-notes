// @vitest-environment happy-dom
import { act, renderHook } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { DEFAULT_PREFS, getPendingWorkspaceStarter, type AppPreferences } from "../app-config"
import { useSettingsStore } from "../use-settings-store"
import { useNewVaultStarter } from "./use-new-vault-starter"

const setPrefs = vi.fn(async (patch: Partial<AppPreferences>) => {
  useSettingsStore.setState((state) => ({ prefs: { ...state.prefs, ...patch } }))
})

function setup(onboarding: Partial<AppPreferences["onboarding"]>) {
  useSettingsStore.setState({
    prefs: { ...DEFAULT_PREFS, onboarding: { ...DEFAULT_PREFS.onboarding, ...onboarding } },
    setPrefs,
  })
  const loadVault = vi.fn(async () => {})
  const openSyncSettings = vi.fn()
  const hook = renderHook(
    ({ vault }: { vault: string | null }) =>
      useNewVaultStarter({ loadVault, vault, openSyncSettings }),
    { initialProps: { vault: null as string | null } },
  )
  return { ...hook, loadVault, openSyncSettings }
}

beforeEach(() => setPrefs.mockClear())

describe("a new folder becomes a vault", () => {
  it("right after the wizard, with its set and without asking, then offers sync once", async () => {
    const { result, rerender, loadVault, openSyncSettings } = setup({
      completed: true,
      starter: "writer",
      firstVaultPending: true,
      syncOfferPending: true,
    })
    let pending: string | null = null
    loadVault.mockImplementation(async () => {
      pending = getPendingWorkspaceStarter()
    })
    act(() => result.current.requestStarter("/notes"))
    expect(result.current.pendingVaultPath).toBeNull()
    expect(loadVault).toHaveBeenCalledWith("/notes")
    expect(pending).toBe("writer")
    expect(setPrefs).toHaveBeenCalledWith({
      onboarding: expect.objectContaining({ firstVaultPending: false, syncOfferPending: false }),
    })
    rerender({ vault: "/notes" })
    expect(openSyncSettings).toHaveBeenCalledTimes(1)
    rerender({ vault: "/other" })
    expect(openSyncSettings).toHaveBeenCalledTimes(1)
  })

  it("later, by asking which set, starting from the one chosen before", async () => {
    const { result, loadVault, openSyncSettings } = setup({ completed: true, starter: "minimal" })
    act(() => result.current.requestStarter("/notes"))
    expect(result.current.pendingVaultPath).toBe("/notes")
    expect(result.current.initialStarterId).toBe("minimal")
    expect(loadVault).not.toHaveBeenCalled()
    await act(() => result.current.confirmStarter("standard"))
    expect(loadVault).toHaveBeenCalledWith("/notes")
    expect(result.current.pendingVaultPath).toBeNull()
    expect(openSyncSettings).not.toHaveBeenCalled()
  })
})
