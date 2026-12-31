import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { DownloadEvent } from "@tauri-apps/plugin-updater"
import { calculateDownloadPercent } from "./app-updater"

const native = vi.hoisted(() => ({
  isTauri: vi.fn(() => true),
  isMobileShell: vi.fn(() => false),
  getCurrentWindow: vi.fn(() => ({ label: "main" })),
  getBundleType: vi.fn(),
  check: vi.fn(),
  relaunch: vi.fn(),
  confirm: vi.fn(),
  warn: vi.fn(),
  flushEditingWindows: vi.fn(),
}))

// SAVE-04: pending edits of every window are flushed before the new version replaces the program.
vi.mock("@/lib/flush-all-windows", () => ({ flushEditingWindows: native.flushEditingWindows }))

vi.mock("@/lib/storage", () => ({
  isTauri: native.isTauri,
}))
vi.mock("@/lib/platform", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/platform")>()
  return {
    ...actual,
    isMobileShell: () => {
      const override = native.isMobileShell()
      return override === undefined ? actual.isMobileShell() : override
    },
  }
})
// The updater never asks a question: an update is installed on the person's own command.
vi.mock("@/lib/confirm", () => ({ confirm: native.confirm }))
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: native.getCurrentWindow }))
vi.mock("@tauri-apps/api/app", () => ({ getBundleType: native.getBundleType }))
vi.mock("@tauri-apps/plugin-updater", () => ({
  check: native.check,
  Update: class {
    constructor(metadata: object) {
      return metadata
    }
  },
}))
vi.mock("@/lib/bindings", () => ({
  commands: {
    checkAppUpdate: async (...args: unknown[]) => ({
      status: "ok",
      data: await native.check(...args),
    }),
    appReleaseVersion: async () => ({ status: "ok", data: "0.1.9-beta.2" }),
  },
}))
vi.mock("@tauri-apps/plugin-process", () => ({ relaunch: native.relaunch }))
vi.mock("@/lib/logger", () => ({
  logger: { warn: native.warn },
  errorType: (error: unknown) => (error instanceof Error ? error.name : "UnknownError"),
}))

beforeEach(() => {
  vi.resetModules()
  vi.resetAllMocks()
  vi.stubEnv("DEV", false)
  native.isTauri.mockReturnValue(true)
  native.isMobileShell.mockReturnValue(false)
  native.getCurrentWindow.mockReturnValue({ label: "main" })
  native.getBundleType.mockResolvedValue("nsis")
  native.check.mockResolvedValue(null)
  native.relaunch.mockResolvedValue(undefined)
  native.flushEditingWindows.mockResolvedValue(true)
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

function availableUpdate() {
  return {
    currentVersion: "0.1.5",
    version: "0.1.6",
    body: "Synthetic release notes",
    download: vi.fn().mockResolvedValue(undefined),
    install: vi.fn().mockResolvedValue(undefined),
    close: vi.fn().mockResolvedValue(undefined),
  }
}

describe("app updater progress", () => {
  it("reports a bounded whole-number percentage", () => {
    expect(calculateDownloadPercent(0, 200)).toBe(0)
    expect(calculateDownloadPercent(51, 200)).toBe(26)
    expect(calculateDownloadPercent(250, 200)).toBe(100)
    expect(calculateDownloadPercent(-10, 200)).toBe(0)
  })

  it("keeps progress indeterminate when the server omits the content length", () => {
    expect(calculateDownloadPercent(50)).toBeNull()
    expect(calculateDownloadPercent(50, 0)).toBeNull()
  })
})

describe("silent startup updates", () => {
  it.each(["app", "appimage"])(
    "waits for native installation before restarting on %s",
    async (bundleType) => {
      native.getBundleType.mockResolvedValue(bundleType)
      const update = availableUpdate()
      let finishInstall!: () => void
      update.download.mockReturnValue(new Promise<void>((resolve) => (finishInstall = resolve)))
      native.check.mockResolvedValue(update)
      const { runAutomaticAppUpdate } = await import("./app-updater")
      let result: string | undefined
      const task = runAutomaticAppUpdate().then((value) => (result = value))
      await vi.waitFor(() => expect(update.download).toHaveBeenCalledOnce())
      expect(result).toBeUndefined()
      expect(native.relaunch).not.toHaveBeenCalled()
      expect(native.confirm).not.toHaveBeenCalled()
      finishInstall()
      await task
      expect(result).toBe("restarting")
      expect(native.relaunch).toHaveBeenCalledOnce()
    },
  )

  it("reports the progress of the startup update, so that the window is not silent", async () => {
    native.getBundleType.mockResolvedValue("app")
    const update = availableUpdate()
    update.download.mockImplementation(async (report: (event: DownloadEvent) => void) => {
      report({ event: "Started", data: { contentLength: 200 } })
      report({ event: "Progress", data: { chunkLength: 50 } })
      report({ event: "Finished" })
    })
    native.check.mockResolvedValue(update)
    const { runAutomaticAppUpdate } = await import("./app-updater")
    const seen: unknown[] = []
    await runAutomaticAppUpdate("stable", (progress) => seen.push(progress))
    expect(seen).toEqual([
      { phase: "downloading", percent: 0 },
      { phase: "downloading", percent: 25 },
      { phase: "installing" },
      { phase: "restarting" },
    ])
  })

  it.each(["deb", "rpm"])("never invokes package-manager password dialogs for %s", async (type) => {
    native.getBundleType.mockResolvedValue(type)
    const { runAutomaticAppUpdate } = await import("./app-updater")
    expect(await runAutomaticAppUpdate()).toBe("ready")
    expect(native.check).not.toHaveBeenCalled()
    expect(native.relaunch).not.toHaveBeenCalled()
    expect(native.confirm).not.toHaveBeenCalled()
  })

  it("opens without updating when the native bundle type cannot be read", async () => {
    native.getBundleType.mockRejectedValue(new Error("Synthetic unavailable bundle type"))
    const { runAutomaticAppUpdate } = await import("./app-updater")
    expect(await runAutomaticAppUpdate()).toBe("ready")
    expect(native.check).not.toHaveBeenCalled()
    expect(native.confirm).not.toHaveBeenCalled()
  })

  it("keeps manual updates available for an existing Linux package installation", async () => {
    native.getBundleType.mockResolvedValue("deb")
    const update = availableUpdate()
    native.check.mockResolvedValue(update)
    const { checkForAppUpdate } = await import("./app-updater")
    const manual = await checkForAppUpdate()
    await manual!.install()
    expect(update.download).toHaveBeenCalledOnce()
    expect(native.getBundleType).not.toHaveBeenCalled()
  })

  it("checks endpoint connectivity with a short timeout and opens when current", async () => {
    const { runAutomaticAppUpdate } = await import("./app-updater")
    expect(await runAutomaticAppUpdate()).toBe("ready")
    expect(native.check).toHaveBeenCalledWith("stable", 5000)
    expect(native.confirm).not.toHaveBeenCalled()
    expect(native.relaunch).not.toHaveBeenCalled()
  })

  it("installs and restarts without asking or opening the old workspace", async () => {
    const update = availableUpdate()
    native.check.mockResolvedValue(update)
    const { runAutomaticAppUpdate } = await import("./app-updater")

    expect(await runAutomaticAppUpdate()).toBe("restarting")
    expect(update.download).toHaveBeenCalledWith(expect.any(Function), { timeout: 600_000 })
    expect(update.install).toHaveBeenCalledWith({ restartAfterInstall: true })
    expect(native.relaunch).toHaveBeenCalledOnce()
    expect(update.close).toHaveBeenCalledOnce()
    expect(native.confirm).not.toHaveBeenCalled()
  })

  it("shares an in-flight check and install across repeated startup calls", async () => {
    const update = availableUpdate()
    let finishCheck!: (result: ReturnType<typeof availableUpdate>) => void
    native.check.mockReturnValue(new Promise((resolve) => (finishCheck = resolve)))
    const { runAutomaticAppUpdate } = await import("./app-updater")
    const first = runAutomaticAppUpdate()
    const second = runAutomaticAppUpdate()
    expect(second).toBe(first)
    await vi.waitFor(() => expect(native.check).toHaveBeenCalledOnce())
    expect(update.download).not.toHaveBeenCalled()
    finishCheck(update)
    expect(await first).toBe("restarting")
    expect(await second).toBe("restarting")
    expect(update.download).toHaveBeenCalledOnce()
    expect(native.relaunch).toHaveBeenCalledOnce()
  })

  it("opens offline without a popup and retries only on a new launch", async () => {
    native.check.mockRejectedValue(new Error("Synthetic network failure"))
    const { runAutomaticAppUpdate } = await import("./app-updater")
    expect(await runAutomaticAppUpdate()).toBe("ready")
    expect(await runAutomaticAppUpdate()).toBe("ready")
    expect(native.check).toHaveBeenCalledOnce()
    expect(native.confirm).not.toHaveBeenCalled()
    expect(native.warn).toHaveBeenCalledWith("updater.automatic_update_failed", {
      errorType: "Error",
    })
  })

  it("writes a failed automatic update into the journal of the notification centre", async () => {
    native.check.mockRejectedValue(new Error("Synthetic network failure"))
    const { runAutomaticAppUpdate } = await import("./app-updater")
    const { useNoticeJournalStore } = await import("@/lib/notices/use-notice-journal-store")
    expect(await runAutomaticAppUpdate()).toBe("ready")
    const entries = useNoticeJournalStore.getState().entries
    expect(entries).toHaveLength(1)
    // Information, not an alarm; the cause is a code, never the text of the error.
    expect(entries[0]).toMatchObject({ kind: "updateFailed", level: "info", params: {} })
    expect(JSON.stringify(entries)).not.toMatch(/Synthetic/)
  })

  it("names the version that could not be installed, so the journal can offer it for download", async () => {
    const update = availableUpdate()
    update.download.mockRejectedValue(new Error("Synthetic rejected update"))
    native.check.mockResolvedValue(update)
    const { runAutomaticAppUpdate } = await import("./app-updater")
    const { useNoticeJournalStore } = await import("@/lib/notices/use-notice-journal-store")
    expect(await runAutomaticAppUpdate()).toBe("ready")
    const entries = useNoticeJournalStore.getState().entries
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({
      kind: "updateFailed",
      level: "info",
      params: { version: "0.1.6" },
    })
    expect(JSON.stringify(entries)).not.toMatch(/Synthetic/)
  })

  it("opens the existing version if download or signature verification fails", async () => {
    const update = availableUpdate()
    update.download.mockRejectedValue(new Error("Synthetic rejected update"))
    native.check.mockResolvedValue(update)
    const { runAutomaticAppUpdate } = await import("./app-updater")
    expect(await runAutomaticAppUpdate()).toBe("ready")
    expect(update.close).toHaveBeenCalledOnce()
    expect(native.relaunch).not.toHaveBeenCalled()
    expect(native.confirm).not.toHaveBeenCalled()
  })

  it("opens if restarting fails and still releases the update resource", async () => {
    const update = availableUpdate()
    native.check.mockResolvedValue(update)
    native.relaunch.mockRejectedValue(new Error("Synthetic restart failure"))
    const { runAutomaticAppUpdate } = await import("./app-updater")
    expect(await runAutomaticAppUpdate()).toBe("ready")
    expect(update.close).toHaveBeenCalledOnce()
  })

  it("does not reopen the old workspace when releasing the resource fails", async () => {
    const update = availableUpdate()
    native.check.mockResolvedValue(update)
    update.close.mockRejectedValue(new Error("Synthetic closed process"))
    const { runAutomaticAppUpdate } = await import("./app-updater")
    expect(await runAutomaticAppUpdate()).toBe("restarting")
  })

  it.each(["settings", "note-secondary"])("skips a secondary window: %s", async (label) => {
    native.getCurrentWindow.mockReturnValue({ label })
    const { runAutomaticAppUpdate } = await import("./app-updater")
    expect(await runAutomaticAppUpdate()).toBe("ready")
    expect(native.check).not.toHaveBeenCalled()
  })

  it("skips browser startup", async () => {
    native.isTauri.mockReturnValue(false)
    const { runAutomaticAppUpdate } = await import("./app-updater")
    expect(await runAutomaticAppUpdate()).toBe("ready")
    expect(native.check).not.toHaveBeenCalled()
  })

  it("skips a mobile shell: no check, no window or bundle probe, no warning, no journal entry", async () => {
    native.isMobileShell.mockReturnValue(true)
    const { runAutomaticAppUpdate } = await import("./app-updater")
    expect(await runAutomaticAppUpdate()).toBe("ready")
    expect(native.check).not.toHaveBeenCalled()
    expect(native.getBundleType).not.toHaveBeenCalled()
    expect(native.warn).not.toHaveBeenCalled()
    const { useNoticeJournalStore } = await import("@/lib/notices/use-notice-journal-store")
    expect(useNoticeJournalStore.getState().entries).toHaveLength(0)
  })

  it("is available in the Android app and on desktop, not on other phones", async () => {
    native.isMobileShell.mockReturnValue(undefined as unknown as boolean)
    const { isAppUpdaterAvailable } = await import("./app-updater")

    vi.stubGlobal("navigator", {
      userAgent:
        "Mozilla/5.0 (Linux; Android 14; sdk_gphone64_arm64 Build/UE1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/133.0.0.0 Mobile Safari/537.36",
    })
    expect(isAppUpdaterAvailable()).toBe(true)
    vi.stubGlobal("navigator", {
      userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15",
    })
    expect(isAppUpdaterAvailable()).toBe(false)
  })

  it("skips development so installed releases never replace the dev executable", async () => {
    vi.stubEnv("DEV", true)
    const { runAutomaticAppUpdate } = await import("./app-updater")
    expect(await runAutomaticAppUpdate()).toBe("ready")
    expect(native.check).not.toHaveBeenCalled()
  })

  it("preserves manual checks and progress reporting", async () => {
    const update = availableUpdate()
    update.download.mockImplementation(async (report: (event: DownloadEvent) => void) => {
      report({ event: "Started", data: { contentLength: 200 } })
      report({ event: "Progress", data: { chunkLength: 100 } })
      report({ event: "Finished" })
    })
    native.check.mockResolvedValue(update)
    const { checkForAppUpdate } = await import("./app-updater")
    const manual = await checkForAppUpdate()
    expect(native.check).toHaveBeenCalledWith("stable", 30_000)
    const progress = vi.fn()
    await manual!.install(progress)
    expect(progress.mock.calls.map(([value]) => value)).toEqual([
      { phase: "downloading", percent: 0 },
      { phase: "downloading", percent: 50 },
      { phase: "installing" },
      { phase: "restarting" },
    ])
  })
})

describe("flushing edits before the update replaces the program (SAVE-04)", () => {
  it("flushes every window after the download and before the install and restart", async () => {
    const update = availableUpdate()
    const order: string[] = []
    update.download.mockImplementation(async () => void order.push("download"))
    native.flushEditingWindows.mockImplementation(async () => (order.push("flush"), true))
    update.install.mockImplementation(async () => void order.push("install"))
    native.relaunch.mockImplementation(async () => void order.push("relaunch"))
    native.check.mockResolvedValue(update)
    const { checkForAppUpdate } = await import("./app-updater")
    await (await checkForAppUpdate())!.install()
    expect(order).toEqual(["download", "flush", "install", "relaunch"])
  })

  it("does not install or restart when the edits could not be flushed", async () => {
    const update = availableUpdate()
    native.flushEditingWindows.mockResolvedValue(false)
    native.check.mockResolvedValue(update)
    const { checkForAppUpdate, UpdateFlushError } = await import("./app-updater")
    const manual = await checkForAppUpdate()
    await expect(manual!.install()).rejects.toBeInstanceOf(UpdateFlushError)
    expect(update.install).not.toHaveBeenCalled()
    expect(native.relaunch).not.toHaveBeenCalled()
    // The update stays available for a retry: the handle is not released.
    expect(update.close).not.toHaveBeenCalled()
  })

  it("does not install or restart when asking the windows throws", async () => {
    const update = availableUpdate()
    native.flushEditingWindows.mockRejectedValue(new Error("Synthetic channel failure"))
    native.check.mockResolvedValue(update)
    const { checkForAppUpdate } = await import("./app-updater")
    const manual = await checkForAppUpdate()
    await expect(manual!.install()).rejects.toThrow()
    expect(update.install).not.toHaveBeenCalled()
    expect(native.relaunch).not.toHaveBeenCalled()
  })
})

describe("native update channels", () => {
  it.each(["beta", "dev"] as const)(
    "passes %s to the native check for manual and startup checks",
    async (channel) => {
      const { checkForAppUpdate, runAutomaticAppUpdate } = await import("./app-updater")
      await checkForAppUpdate(channel)
      expect(native.check).toHaveBeenLastCalledWith(channel, 30_000)
      await runAutomaticAppUpdate(channel)
      expect(native.check).toHaveBeenLastCalledWith(channel, 5_000)
    },
  )

  it("shows the beta release identity instead of losing its build number", async () => {
    const { getCurrentAppVersion } = await import("./app-updater")
    expect(await getCurrentAppVersion()).toBe("0.1.9-beta.2")
  })
})
