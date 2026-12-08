// @vitest-environment happy-dom
import * as React from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, render, screen } from "@testing-library/react"

const state = vi.hoisted(() => ({
  tauri: false,
  onboardingCompleted: false,
}))

vi.mock("./lib/storage", () => ({ isTauri: () => state.tauri }))
vi.mock("./components/workspace/workspace", () => ({ Workspace: () => <p>workspace-mounted</p> }))
vi.mock("./components/workspace/welcome/welcome-wizard", () => ({
  WelcomeWizard: () => <p>welcome-wizard-mounted</p>,
}))
vi.mock("./components/workspace/settings-dialog", () => ({
  StandaloneSettingsWindow: () => <p>settings-window-mounted</p>,
}))
vi.mock("./components/workspace/external-conflict-dialog", () => ({
  ExternalConflictDialog: () => null,
}))
vi.mock("./components/workspace/emoji-picker-warmup", () => ({
  EmojiPickerWarmup: () => null,
}))
vi.mock("./components/workspace/use-settings-store", () => ({
  useApplyPreferences: () => true,
  useWindowStatePersistence: () => true,
  useSettingsStore: (select: (s: unknown) => unknown) =>
    select({
      prefs: {
        updates: { autoUpdate: false, channel: "stable" },
        onboarding: { completed: state.onboardingCompleted },
      },
    }),
}))
vi.mock("./lib/app-updater", () => ({ runAutomaticAppUpdate: vi.fn() }))
vi.mock("./components/theme-provider", () => ({
  ThemeProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}))
vi.mock("./components/ui/tooltip-provider", () => ({ TooltipProvider: () => null }))
vi.mock("./components/confirm-dialog-host", () => ({ ConfirmDialogHost: () => null }))

async function mountWith(search: string) {
  window.history.replaceState(null, "", `/${search}`)
  vi.resetModules()
  const { default: App } = await import("./App")
  render(<App />)
}

beforeEach(() => {
  state.tauri = false
  state.onboardingCompleted = false
})

afterEach(() => {
  cleanup()
  window.history.replaceState(null, "", "/")
})

describe("first-launch welcome gate in App", () => {
  it("shows the welcome wizard on a clean desktop install", async () => {
    state.tauri = true
    state.onboardingCompleted = false
    await mountWith("")
    expect(await screen.findByText("welcome-wizard-mounted")).toBeTruthy()
  })

  it("skips the welcome wizard on desktop when onboarding is already completed", async () => {
    state.tauri = true
    state.onboardingCompleted = true
    await mountWith("")
    expect(await screen.findByText("workspace-mounted")).toBeTruthy()
    expect(screen.queryByText("welcome-wizard-mounted")).toBeNull()
  })

  it("hides the welcome wizard in browser dev without ?ambyWelcome", async () => {
    state.tauri = false
    state.onboardingCompleted = false
    await mountWith("")
    expect(await screen.findByText("workspace-mounted")).toBeTruthy()
    expect(screen.queryByText("welcome-wizard-mounted")).toBeNull()
  })

  it("shows the welcome wizard in browser dev when ?ambyWelcome is present", async () => {
    state.tauri = false
    state.onboardingCompleted = false
    await mountWith("?ambyWelcome")
    expect(await screen.findByText("welcome-wizard-mounted")).toBeTruthy()
  })

  it("never shows the welcome wizard in the standalone settings window", async () => {
    state.tauri = true
    state.onboardingCompleted = false
    await mountWith("?ambyView=settings")
    expect(await screen.findByText("settings-window-mounted")).toBeTruthy()
    expect(screen.queryByText("welcome-wizard-mounted")).toBeNull()
  })
})
