// @vitest-environment happy-dom
import * as React from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, render, screen } from "@testing-library/react"
import type { StartupUpdateResult, UpdateInstallProgress } from "./lib/app-updater"
import i18n from "./lib/i18n"

type Report = (progress: UpdateInstallProgress) => void
const updater = vi.hoisted(() => ({
  report: undefined as unknown,
  finish: undefined as unknown,
}))

vi.mock("./lib/storage", () => ({ isTauri: () => true }))
vi.mock("./components/workspace/workspace", () => ({ Workspace: () => <p>workspace-mounted</p> }))
vi.mock("./components/workspace/external-conflict-dialog", () => ({
  ExternalConflictDialog: () => null,
}))
vi.mock("./components/workspace/emoji-picker-warmup", () => ({ EmojiPickerWarmup: () => null }))
vi.mock("./components/workspace/vault-preparing", () => ({ VaultPreparing: () => null }))
vi.mock("./components/workspace/settings/app-icon-theme-sync", () => ({
  AppIconThemeSync: () => null,
}))
vi.mock("./components/workspace/use-settings-store", () => ({
  useApplyPreferences: () => true,
  useWindowStatePersistence: () => true,
  useSettingsStore: (select: (s: unknown) => unknown) =>
    select({
      prefs: { updates: { autoUpdate: true, channel: "dev" }, onboarding: { completed: true } },
    }),
}))
vi.mock("./lib/app-updater", () => ({
  runAutomaticAppUpdate: (_channel: string, report: Report) => {
    updater.report = report
    return new Promise<StartupUpdateResult>((resolve) => (updater.finish = resolve))
  },
}))
vi.mock("./components/theme-provider", () => ({
  ThemeProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}))
vi.mock("./components/ui/tooltip-provider", () => ({ TooltipProvider: () => null }))
vi.mock("./components/confirm-dialog-host", () => ({ ConfirmDialogHost: () => null }))

afterEach(cleanup)

describe("the start of Amby while an update is installed", () => {
  it("says what is happening, and opens the workspace when the update did not work", async () => {
    await i18n.changeLanguage("en")
    vi.stubEnv("DEV", false)
    vi.resetModules()
    const { default: App } = await import("./App")
    render(<App />)
    // The short check says nothing: most starts have no update.
    expect(screen.queryByRole("status")).toBeNull()

    const report = updater.report as Report
    act(() => report({ phase: "downloading", percent: 40 }))
    expect(screen.getByText("Downloading update: 40%")).toBeTruthy()
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("40")
    act(() => report({ phase: "installing" }))
    expect(screen.queryByRole("progressbar")).toBeNull()
    expect(screen.queryByText("workspace-mounted")).toBeNull()

    await act(async () => (updater.finish as (r: StartupUpdateResult) => void)("ready"))
    expect(screen.getByText("workspace-mounted")).toBeTruthy()
  })
})
