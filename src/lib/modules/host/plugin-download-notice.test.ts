// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useAppNoticesStore } from "@/components/workspace/notices/use-app-notices-store"
import {
  dismissPluginDownloadNotice,
  maybeNotifyPluginNeedsDownload,
  pluginDownloadNoticeId,
  resetPluginDownloadNoticeSessionForTest,
} from "./plugin-download-notice"

const mocks = vi.hoisted(() => ({
  packaged: true,
  installPluginPackage: vi.fn(),
}))

vi.mock("../package-manager/controls", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../package-manager/controls")>()),
  isPackagedPluginInstall: () => mocks.packaged,
}))

vi.mock("@/components/workspace/settings/use-module-install-flow", () => ({
  installPluginPackage: mocks.installPluginPackage,
}))

beforeEach(() => {
  localStorage.clear()
  mocks.packaged = true
  mocks.installPluginPackage.mockReset()
  useAppNoticesStore.setState({ notices: [] })
  resetPluginDownloadNoticeSessionForTest()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe("one-time plugin download notice", () => {
  it("does not post any notice in dev mode", () => {
    mocks.packaged = false
    const posted = maybeNotifyPluginNeedsDownload("amby.creative", { appVersion: "0.1.10" })
    expect(posted).toBe(false)
    expect(useAppNoticesStore.getState().notices).toEqual([])
  })

  it("posts one warning notice per app session and does not duplicate on subsequent workspaces", () => {
    expect(maybeNotifyPluginNeedsDownload("amby.creative", { appVersion: "0.1.10" })).toBe(true)
    expect(maybeNotifyPluginNeedsDownload("amby.creative", { appVersion: "0.1.10" })).toBe(false)

    const notices = useAppNoticesStore.getState().notices
    expect(notices).toHaveLength(1)
    expect(notices[0]).toMatchObject({
      id: pluginDownloadNoticeId("amby.creative"),
      level: "warning",
      titleKey: "notices.app.pluginNeedsDownload.title",
      lineKey: "notices.app.pluginNeedsDownload.line",
    })
    expect(notices[0].action?.labelKey).toBe("notices.app.pluginNeedsDownload.action")
  })

  it("suppresses the notice after user dismissal until the next app version", () => {
    expect(maybeNotifyPluginNeedsDownload("amby.creative", { appVersion: "0.1.10" })).toBe(true)
    const id = pluginDownloadNoticeId("amby.creative")
    useAppNoticesStore.getState().dismiss(id, { byUser: true })
    expect(useAppNoticesStore.getState().notices).toEqual([])

    // New app session on the same version: still suppressed.
    resetPluginDownloadNoticeSessionForTest()
    expect(maybeNotifyPluginNeedsDownload("amby.creative", { appVersion: "0.1.10" })).toBe(false)
    expect(useAppNoticesStore.getState().notices).toEqual([])

    // Next app version: notice appears again.
    resetPluginDownloadNoticeSessionForTest()
    expect(maybeNotifyPluginNeedsDownload("amby.creative", { appVersion: "0.1.11" })).toBe(true)
    expect(useAppNoticesStore.getState().notices).toHaveLength(1)
  })

  it("runs the install flow from the notice action, dismisses the notice, and activates on success", async () => {
    mocks.installPluginPackage.mockResolvedValue({ ok: true })
    const onInstalled = vi.fn().mockResolvedValue(undefined)
    maybeNotifyPluginNeedsDownload("amby.creative", {
      appVersion: "0.1.10",
      onInstalled,
    })

    const notice = useAppNoticesStore.getState().notices[0]
    await notice.action?.run()

    expect(mocks.installPluginPackage).toHaveBeenCalledWith("amby.creative")
    expect(onInstalled).toHaveBeenCalledTimes(1)
    expect(useAppNoticesStore.getState().notices).toEqual([])
  })

  it("keeps the notice retryable with a localized failure line if download fails", async () => {
    mocks.installPluginPackage.mockResolvedValue({ ok: false, errorText: "Download failed" })
    const onInstalled = vi.fn()
    maybeNotifyPluginNeedsDownload("amby.creative", {
      appVersion: "0.1.10",
      onInstalled,
    })

    const notice = useAppNoticesStore.getState().notices[0]
    await notice.action?.run()

    expect(onInstalled).not.toHaveBeenCalled()
    const updated = useAppNoticesStore.getState().notices[0]
    expect(updated.lineKey).toBe("notices.app.pluginNeedsDownload.failedLine")
    expect(updated.action?.busy).toBe(false)

    dismissPluginDownloadNotice("amby.creative")
    expect(useAppNoticesStore.getState().notices).toEqual([])
  })
})
