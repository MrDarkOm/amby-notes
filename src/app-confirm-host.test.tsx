// @vitest-environment happy-dom
// The confirmation host lives outside the workspace so it can also ask before preferences load.
import * as React from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, render, screen } from "@testing-library/react"

const state = vi.hoisted(() => ({ preferencesReady: true }))

vi.mock("./components/workspace/workspace", () => ({ Workspace: () => <p>workspace</p> }))
vi.mock("./components/workspace/external-conflict-dialog", () => ({
  ExternalConflictDialog: () => null,
}))
vi.mock("./components/workspace/use-settings-store", () => ({
  useApplyPreferences: () => state.preferencesReady,
  useWindowStatePersistence: () => true,
  useSettingsStore: (select: (state: unknown) => unknown) =>
    select({
      prefs: {
        updates: { autoUpdate: false, channel: "stable" },
        onboarding: { completed: true },
      },
    }),
}))
vi.mock("./lib/app-updater", () => ({ runAutomaticAppUpdate: vi.fn() }))
vi.mock("./components/theme-provider", () => ({
  ThemeProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}))
vi.mock("./components/ui/tooltip-provider", () => ({ TooltipProvider: () => null }))

async function mountApp(search: string) {
  window.history.replaceState(null, "", `/${search}`)
  vi.resetModules()
  const { default: App } = await import("./App")
  const { confirm } = await import("./lib/confirm")
  render(<App />)
  return confirm
}

beforeEach(() => {
  window.localStorage.clear()
  state.preferencesReady = true
})
afterEach(() => {
  cleanup()
  window.history.replaceState(null, "", "/")
})

describe("the host of the confirmation window in App", () => {
  it("answers in the main window", async () => {
    const confirm = await mountApp("")
    expect(await screen.findByText("workspace")).toBeTruthy()
    act(() => {
      void confirm({ title: "Удалить «План»?", confirmLabel: "Удалить", destructive: true })
    })
    expect(screen.getByRole("alertdialog", { name: "Удалить «План»?" })).toBeTruthy()
  })

  it("answers before the workspace mounts", async () => {
    state.preferencesReady = false
    const confirm = await mountApp("")
    expect(screen.queryByText("workspace")).toBeNull()
    act(() => {
      void confirm({ title: "Сбросить настройки?", confirmLabel: "Сбросить", destructive: true })
    })
    expect(screen.getByRole("alertdialog", { name: "Сбросить настройки?" })).toBeTruthy()
  })
})
