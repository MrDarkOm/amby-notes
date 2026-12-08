// @vitest-environment happy-dom
import { cleanup, renderHook } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { DEFAULT_PREFS, type AppPreferences } from "../app-config"
import { useSettingsStore } from "../use-settings-store"
import { useVaultSyncOffer } from "./use-vault-sync-offer"

afterEach(cleanup)

it("offers sync once after a vault opens and keeps the selected starter", () => {
  const onboarding = { completed: true, starter: "writer", syncOfferPending: true } as const
  const setPrefs = vi.fn(async (patch: Partial<AppPreferences>) => {
    useSettingsStore.setState((state) => ({ prefs: { ...state.prefs, ...patch } }))
  })
  useSettingsStore.setState({ prefs: { ...DEFAULT_PREFS, onboarding }, setPrefs })
  const openSyncSettings = vi.fn()
  const { rerender } = renderHook(
    ({ vault }: { vault: string | null }) => useVaultSyncOffer(vault, openSyncSettings),
    { initialProps: { vault: null as string | null } },
  )
  expect(setPrefs).not.toHaveBeenCalled()
  expect(openSyncSettings).not.toHaveBeenCalled()
  rerender({ vault: "/notes" })
  expect(setPrefs).toHaveBeenCalledWith({ onboarding: { ...onboarding, syncOfferPending: false } })
  expect(openSyncSettings).toHaveBeenCalledTimes(1)
  rerender({ vault: "/other" })
  expect(openSyncSettings).toHaveBeenCalledTimes(1)
})
