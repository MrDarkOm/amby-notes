// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import i18n from "@/lib/i18n"
import { AndroidUpdateError } from "@/lib/android-updater"
import { UpdateFlushError, type UpdateInstallProgress } from "@/lib/app-updater"
import { useAndroidUpdateStore } from "@/lib/android-update-store"
import { useAppNoticesStore } from "../notices/use-app-notices-store"
import { AndroidUpdateSettings } from "./android-update-settings"
import { checkForUpdateOnStart } from "./android-update-startup"

const settings = vi.hoisted(() => ({
  updates: { autoUpdate: true, channel: "stable" as const, mobileData: false },
  setPrefs: vi.fn(),
}))
const updater = vi.hoisted(() => ({ check: vi.fn(), openSettings: vi.fn() }))

vi.mock("@/components/workspace/use-settings-store", () => ({
  useSettingsStore: (select: (state: unknown) => unknown) =>
    select({
      prefs: { updates: settings.updates },
      setPrefs: settings.setPrefs,
      devChannel: false,
    }),
}))
vi.mock("@/lib/use-dev-updates-launch", () => ({ useDevUpdatesLaunch: () => false }))
vi.mock("@/lib/app-updater", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/app-updater")>()),
  checkForAppUpdate: updater.check,
  getCurrentAppVersion: async () => "0.1.11-beta.1",
  isAppUpdaterAvailable: () => true,
}))
vi.mock("@/lib/storage/updater-port", () => ({
  openAndroidInstallSettings: updater.openSettings,
}))

function update() {
  return {
    currentVersion: "0.1.11-beta.1",
    version: "0.1.12",
    notes: null,
    install: vi.fn(async (..._: unknown[]) => {}),
    cancel: vi.fn(async () => {}),
    close: vi.fn(async () => {}),
  }
}

const press = (name: RegExp) => fireEvent.click(screen.getByRole("button", { name }))

async function offer(found = update()) {
  updater.check.mockResolvedValue(found)
  render(<AndroidUpdateSettings />)
  press(/check now/i)
  await screen.findByRole("button", { name: /update to 0\.1\.12/i })
  return found
}

beforeEach(async () => {
  await i18n.changeLanguage("en")
  settings.updates = { autoUpdate: true, channel: "stable", mobileData: false }
  settings.setPrefs.mockReset()
  updater.check.mockReset().mockResolvedValue(null)
  updater.openSettings.mockReset().mockResolvedValue({ status: "ok", data: null })
  useAndroidUpdateStore.getState().reset()
  useAppNoticesStore.setState({ notices: [] })
})
afterEach(cleanup)

describe("Android update settings", () => {
  it("shows the full version and stores the mobile data switch, off by default", async () => {
    render(<AndroidUpdateSettings />)
    expect(await screen.findByText("0.1.11-beta.1")).toBeTruthy()
    const toggle = screen.getByRole("switch", { name: /mobile data/i })
    expect(toggle.getAttribute("aria-checked")).toBe("false")
    fireEvent.click(toggle)
    expect(settings.setPrefs).toHaveBeenCalledWith({
      updates: { ...settings.updates, mobileData: true },
    })
    // Android asks for the installation itself: the switches do not promise it.
    expect(document.body.textContent).not.toMatch(/install.*without|restart without/i)
  })

  it("with the switch off on a metered network explains that Wi-Fi is needed", async () => {
    const found = await offer()
    found.install.mockRejectedValue(new AndroidUpdateError("metered_network"))
    press(/update to/i)
    expect(await screen.findByText(/Wi-Fi/)).toBeTruthy()
    expect(found.install).toHaveBeenCalledWith(expect.any(Function), { allowMobileData: false })
  })

  it("with the switch on the download may use mobile data", async () => {
    settings.updates = { ...settings.updates, mobileData: true }
    const found = await offer()
    press(/update to/i)
    await waitFor(() =>
      expect(found.install).toHaveBeenCalledWith(expect.any(Function), { allowMobileData: true }),
    )
  })

  it("shows progress and cancels", async () => {
    const found = await offer()
    let stop!: (error: Error) => void
    found.install.mockImplementation((report: unknown) => {
      const notify = report as (progress: UpdateInstallProgress) => void
      notify({ phase: "downloading", percent: 40 })
      return new Promise<void>((_, reject) => (stop = reject))
    })
    found.cancel.mockImplementation(async () => stop(new AndroidUpdateError("cancelled")))
    press(/update to/i)
    expect(await screen.findByText(/40%/)).toBeTruthy()
    press(/cancel/i)
    await screen.findByRole("button", { name: /update to 0\.1\.12/i })
    expect(screen.queryByText(/could not/i)).toBeNull()
  })

  it.each([
    [new UpdateFlushError(), /save/i],
    [new AndroidUpdateError("download_failed"), /could not install 0\.1\.12/i],
    [new AndroidUpdateError("conflict"), /signed|signature/i],
    [new AndroidUpdateError("storage"), /space/i],
    [new AndroidUpdateError("blocked"), /blocked/i],
  ])("explains a failure (%s)", async (error, words) => {
    const found = await offer()
    found.install.mockRejectedValue(error)
    press(/update to/i)
    expect((await screen.findAllByText(words)).length).toBeGreaterThan(0)
  })

  it("opens the system screen when installs are not allowed yet", async () => {
    const found = await offer()
    found.install.mockRejectedValue(new AndroidUpdateError("permission_needed"))
    press(/update to/i)
    fireEvent.click(await screen.findByRole("button", { name: /open settings/i }))
    expect(updater.openSettings).toHaveBeenCalled()
  })
})

describe("check at start", () => {
  it("posts one calm notice and downloads nothing", async () => {
    const found = update()
    updater.check.mockResolvedValue(found)
    await checkForUpdateOnStart("beta")
    await checkForUpdateOnStart("beta")
    const notices = useAppNoticesStore.getState().notices
    expect(notices).toHaveLength(1)
    expect(notices[0]).toMatchObject({ level: "warning", params: { version: "0.1.12" } })
    expect(found.install).not.toHaveBeenCalled()
  })

  it("says nothing when the app is current or the check fails", async () => {
    await checkForUpdateOnStart("stable")
    updater.check.mockRejectedValue(new Error("offline"))
    await checkForUpdateOnStart("stable")
    expect(useAppNoticesStore.getState().notices).toEqual([])
  })
})
