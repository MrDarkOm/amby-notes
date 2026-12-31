// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import i18n from "@/lib/i18n"
import { chooseOption, selectedText } from "@/lib/test-utils/amby-select"
import type { UpdateChannelPref } from "../app-config"
import { UpdateSettings } from "./settings-updates"

const settings = vi.hoisted(() => ({
  updates: { autoUpdate: true, channel: "stable" as UpdateChannelPref },
  setPrefs: vi.fn(),
  devChannel: false,
}))

const launch = vi.hoisted(() => ({ enabled: false }))
vi.mock("@/lib/use-dev-updates-launch", () => ({
  useDevUpdatesLaunch: () => launch.enabled,
}))

const updater = vi.hoisted(() => ({
  check: vi.fn(),
  currentVersion: vi.fn(),
  available: vi.fn(),
}))

vi.mock("@/components/workspace/use-settings-store", () => ({
  useSettingsStore: (select: (state: unknown) => unknown) =>
    select({
      prefs: { updates: settings.updates },
      setPrefs: settings.setPrefs,
      devChannel: settings.devChannel,
    }),
}))

vi.mock("@/lib/app-updater", () => ({
  checkForAppUpdate: updater.check,
  getCurrentAppVersion: updater.currentVersion,
  isAppUpdaterAvailable: updater.available,
  UpdateFlushError: class UpdateFlushError extends Error {},
}))

const browser = vi.hoisted(() => ({ open: vi.fn() }))
vi.mock("../tiptap/external-open", () => ({ openWebAddressInBrowser: browser.open }))

function availableUpdate() {
  return {
    currentVersion: "0.1.9",
    version: "0.2.0",
    notes: null,
    install: vi.fn(async () => {}),
    close: vi.fn(async () => {}),
  }
}

function channelSelect() {
  return screen.getByRole("combobox", { name: "Канал обновлений" })
}

beforeEach(async () => {
  await i18n.changeLanguage("ru")
  settings.updates = { autoUpdate: true, channel: "stable" }
  settings.devChannel = false
  launch.enabled = false
  settings.setPrefs.mockReset()
  settings.setPrefs.mockImplementation(async (patch: { updates?: typeof settings.updates }) => {
    if (patch.updates) settings.updates = { ...settings.updates, ...patch.updates }
  })
  updater.check.mockReset().mockResolvedValue(null)
  updater.currentVersion.mockReset().mockResolvedValue("0.1.9")
  updater.available.mockReset().mockReturnValue(true)
  browser.open.mockReset()
})

afterEach(cleanup)

describe("update channel preference", () => {
  it("offers stable by default and explains what each channel receives", async () => {
    render(<UpdateSettings />)
    expect(selectedText("Канал обновлений")).toBe("Стабильный")
    expect(screen.getByRole("img", { name: /только финальные стабильные версии/i })).toBeTruthy()

    fireEvent.click(channelSelect())
    expect(await screen.findByRole("option", { name: "Стабильный" })).toBeTruthy()
    fireEvent.click(screen.getByRole("option", { name: "Бета" }))
    expect(screen.getByRole("img", { name: /бета-версии и последующие финальные/i })).toBeTruthy()
    expect(
      screen.getByRole("img", {
        name: /при возврате на стабильный канал откат не устанавливается/i,
      }),
    ).toBeTruthy()
  })

  it("persists a selected channel together with the current automatic-update setting", async () => {
    render(<UpdateSettings />)
    await chooseOption("Канал обновлений", "Бета")

    await waitFor(() =>
      expect(settings.setPrefs).toHaveBeenCalledWith({
        updates: { autoUpdate: true, channel: "beta" },
      }),
    )
    expect(settings.updates).toEqual({ autoUpdate: true, channel: "beta" })
  })

  it("hides Dev by default", async () => {
    await i18n.changeLanguage("en")
    render(<UpdateSettings />)
    fireEvent.click(screen.getByRole("combobox", { name: "Update channel" }))
    await screen.findByRole("option", { name: "Stable" })
    expect(screen.queryByRole("option", { name: "Dev" })).toBeNull()
  })

  it("offers Dev when Amby was launched with the flag", async () => {
    await i18n.changeLanguage("en")
    launch.enabled = true
    render(<UpdateSettings />)
    fireEvent.click(screen.getByRole("combobox", { name: "Update channel" }))
    expect(await screen.findByRole("option", { name: "Dev" })).toBeTruthy()
  })

  it("shows the saved Dev channel and hides it after switching away", async () => {
    await i18n.changeLanguage("en")
    settings.updates = { autoUpdate: true, channel: "dev" }
    render(<UpdateSettings />)
    expect(selectedText("Update channel")).toBe("Dev")
    await chooseOption("Update channel", "Stable")
    fireEvent.click(screen.getByRole("combobox", { name: "Update channel" }))
    await screen.findByRole("option", { name: "Stable" })
    expect(screen.queryByRole("option", { name: "Dev" })).toBeNull()
    expect(screen.queryByText(/back up your vault first/i)).toBeNull()
  })

  it("shows the Dev warning, persists the choice, and checks the Dev channel", async () => {
    await i18n.changeLanguage("en")
    settings.devChannel = true
    render(<UpdateSettings />)
    await chooseOption("Update channel", "Dev")

    expect(selectedText("Update channel")).toBe("Dev")
    expect(screen.getByText(/back up your vault first/i)).toBeTruthy()
    expect(screen.getByText(/switching back does not downgrade/i)).toBeTruthy()
    await waitFor(() => expect(settings.updates).toEqual({ autoUpdate: true, channel: "dev" }))
    fireEvent.click(screen.getByRole("button", { name: "Check now" }))
    expect(updater.check).toHaveBeenLastCalledWith("dev")
  })

  it("preserves the selected channel when automatic updates are toggled", async () => {
    settings.updates = { autoUpdate: true, channel: "beta" }
    render(<UpdateSettings />)
    fireEvent.click(screen.getByRole("switch"))

    await waitFor(() =>
      expect(settings.setPrefs).toHaveBeenCalledWith({
        updates: { autoUpdate: false, channel: "beta" },
      }),
    )
  })

  it("checks the selected channel and discards an already found update after switching", async () => {
    const update = availableUpdate()
    updater.check.mockResolvedValue(update)
    render(<UpdateSettings />)
    fireEvent.click(screen.getByRole("button", { name: "Проверить" }))
    await screen.findByRole("button", { name: /Установить 0\.2\.0/ })
    expect(updater.check).toHaveBeenCalledWith("stable")

    await chooseOption("Канал обновлений", "Бета")
    await waitFor(() => expect(update.close).toHaveBeenCalledOnce())
    expect(screen.queryByRole("button", { name: /Установить 0\.2\.0/ })).toBeNull()
    expect(update.install).not.toHaveBeenCalled()
  })

  it("closes and ignores a stale result when another window changes the channel mid-check", async () => {
    let resolveCheck: (value: ReturnType<typeof availableUpdate>) => void = () => {}
    updater.check.mockReturnValue(
      new Promise((resolve) => {
        resolveCheck = resolve
      }),
    )
    const view = render(<UpdateSettings />)
    fireEvent.click(screen.getByRole("button", { name: "Проверить" }))
    await screen.findByText(/Проверяем GitHub Releases/)

    settings.updates = { autoUpdate: true, channel: "beta" }
    view.rerender(<UpdateSettings />)
    const staleUpdate = availableUpdate()
    resolveCheck(staleUpdate)

    await waitFor(() => expect(staleUpdate.close).toHaveBeenCalledOnce())
    expect(updater.check).toHaveBeenCalledWith("stable")
    expect(screen.queryByRole("button", { name: /Установить 0\.2\.0/ })).toBeNull()
    expect(staleUpdate.install).not.toHaveBeenCalled()
  })

  it("closes a late update result when the settings panel unmounts during a check", async () => {
    let resolveCheck: (value: ReturnType<typeof availableUpdate>) => void = () => {}
    updater.check.mockReturnValue(
      new Promise((resolve) => {
        resolveCheck = resolve
      }),
    )
    const view = render(<UpdateSettings />)
    fireEvent.click(screen.getByRole("button", { name: "Проверить" }))
    await screen.findByText(/Проверяем GitHub Releases/)
    view.unmount()

    const lateUpdate = availableUpdate()
    resolveCheck(lateUpdate)
    await waitFor(() => expect(lateUpdate.close).toHaveBeenCalledOnce())
    expect(lateUpdate.install).not.toHaveBeenCalled()
  })

  it("discards an available update when another window changes the channel", async () => {
    const staleUpdate = availableUpdate()
    updater.check.mockResolvedValue(staleUpdate)
    const view = render(<UpdateSettings />)
    fireEvent.click(screen.getByRole("button", { name: "Проверить" }))
    await screen.findByRole("button", { name: /Установить 0\.2\.0/ })

    settings.updates = { autoUpdate: true, channel: "beta" }
    view.rerender(<UpdateSettings />)

    await waitFor(() => expect(staleUpdate.close).toHaveBeenCalledOnce())
    expect(screen.queryByRole("button", { name: /Установить 0\.2\.0/ })).toBeNull()
    expect(staleUpdate.install).not.toHaveBeenCalled()
  })

  it("keeps an already running install alive if another window changes the channel", async () => {
    let finishInstall: (() => void) | undefined
    const update = availableUpdate()
    update.install.mockImplementation(
      () => new Promise<void>((resolve) => (finishInstall = resolve)),
    )
    updater.check.mockResolvedValue(update)
    const view = render(<UpdateSettings />)
    fireEvent.click(screen.getByRole("button", { name: "Проверить" }))
    await screen.findByRole("button", { name: /Установить 0\.2\.0/ })
    fireEvent.click(screen.getByRole("button", { name: /Установить 0\.2\.0/ }))
    await waitFor(() => expect(update.install).toHaveBeenCalledOnce())

    settings.updates = { autoUpdate: true, channel: "beta" }
    view.rerender(<UpdateSettings />)
    expect(update.close).not.toHaveBeenCalled()

    finishInstall?.()
  })
})

// When the updater cannot install a version, the person can still get it: the line under the button
// says so and links to the release of that version on GitHub (docs/notices.md: the answer is shown
// where the person clicked).
describe("a failed update install", () => {
  it("says the version was not installed and links to its release for a manual download", async () => {
    const update = availableUpdate()
    update.install.mockRejectedValue(new Error("Synthetic signed version mismatch"))
    updater.check.mockResolvedValue(update)
    render(<UpdateSettings />)
    fireEvent.click(screen.getByRole("button", { name: "Проверить" }))
    fireEvent.click(await screen.findByRole("button", { name: /Установить 0\.2\.0/ }))

    expect(await screen.findByText(/Не удалось установить 0\.2\.0/)).toBeTruthy()
    expect(screen.queryByText(/Synthetic/)).toBeNull()
    const link = screen.getByRole("link", { name: "Скачать версию вручную" })
    expect(link.getAttribute("href")).toBe(
      "https://github.com/MrDarkOm/amby-notes/releases/tag/v0.2.0",
    )
    fireEvent.click(link)
    expect(browser.open).toHaveBeenCalledWith(
      "https://github.com/MrDarkOm/amby-notes/releases/tag/v0.2.0",
    )
  })

  it("says open edits could not be saved, offers no download and lets the person retry", async () => {
    const { UpdateFlushError } = await import("@/lib/app-updater")
    const update = availableUpdate()
    update.install.mockRejectedValueOnce(new UpdateFlushError())
    updater.check.mockResolvedValue(update)
    render(<UpdateSettings />)
    fireEvent.click(screen.getByRole("button", { name: "Проверить" }))
    fireEvent.click(await screen.findByRole("button", { name: /Установить 0\.2\.0/ }))

    expect(await screen.findByText(/открытые правки не удалось сохранить/)).toBeTruthy()
    expect(screen.queryByRole("link", { name: "Скачать версию вручную" })).toBeNull()
    // The same button tries again.
    fireEvent.click(screen.getByRole("button", { name: /Установить 0\.2\.0/ }))
    await waitFor(() => expect(update.install).toHaveBeenCalledTimes(2))
  })

  it("offers no download when only the check failed, as no version is known", async () => {
    updater.check.mockRejectedValue(new Error("Synthetic network failure"))
    render(<UpdateSettings />)
    fireEvent.click(screen.getByRole("button", { name: "Проверить" }))
    expect(await screen.findByText(/Не удалось проверить обновления/)).toBeTruthy()
    expect(screen.queryByRole("link", { name: "Скачать версию вручную" })).toBeNull()
  })
})
