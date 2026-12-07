// @vitest-environment happy-dom
import * as React from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, renderHook } from "@testing-library/react"
import { logger } from "@/lib/logger"
import { installFailureText } from "@/lib/modules/package-manager/install-errors"
import { MODULE_REGISTRY, type ModuleDef } from "../modules"
import { useModuleInstallFlow } from "./use-module-install-flow"

const mocks = vi.hoisted(() => ({
  install: vi.fn(),
  installBundled: vi.fn(),
  packaged: false,
}))
vi.mock("@/lib/modules/package-manager/catalog-install", () => ({
  installCatalogModule: mocks.install,
}))
vi.mock("@/lib/modules/global-registry", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/modules/global-registry")>()),
  installBundledPlugin: mocks.installBundled,
}))
vi.mock("@/lib/modules/package-manager/controls", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/modules/package-manager/controls")>()),
  isPackagedPluginInstall: () => mocks.packaged,
}))

const creative = MODULE_REGISTRY.find((m) => m.id === "creative")!
const secondPlugin: ModuleDef = {
  ...creative,
  id: "second-plugin",
}

function setup() {
  const applyPreset = vi.fn(async () => {})
  const hook = renderHook(() => {
    const [installed, setInstalled] = React.useState<Set<string>>(new Set())
    const flow = useModuleInstallFlow({
      setInstalledModuleIds: setInstalled,
      applyPreset,
    })
    return { flow, installed }
  })
  return { hook, applyPreset }
}

beforeEach(() => {
  mocks.packaged = false
  mocks.install.mockReset().mockResolvedValue({ result: { success: true }, targetVersion: "1.0.0" })
  mocks.installBundled.mockReset().mockResolvedValue(true)
  vi.spyOn(logger, "warn").mockImplementation(() => null)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe("useModuleInstallFlow", () => {
  it("installs every missing plugin of a preset in dev mode, then applies the preset", async () => {
    const { hook, applyPreset } = setup()
    act(() =>
      hook.result.current.flow.askToInstallForPreset({
        presetId: "workshop",
        presetLabel: "Workshop",
        missingModules: [creative, secondPlugin],
      }),
    )
    expect(hook.result.current.flow.missingPresetModalOpen).toBe(true)

    await act(() => hook.result.current.flow.downloadAllMissing())

    expect(mocks.installBundled).toHaveBeenCalledTimes(2)
    expect(hook.result.current.installed.has("amby.creative")).toBe(true)
    expect(hook.result.current.installed.has("second-plugin")).toBe(true)
    expect(applyPreset).toHaveBeenCalledWith("workshop")
    expect(hook.result.current.flow.missingPresetModalOpen).toBe(false)
    expect(hook.result.current.flow.downloadProgress).toBeNull()
    expect(hook.result.current.flow.isDownloadingMissing).toBe(false)
  })

  it("stops at the first failed plugin in packaged mode, keeps earlier ones installed and does not apply", async () => {
    mocks.packaged = true
    mocks.install
      .mockResolvedValueOnce({ result: { success: true }, targetVersion: "1.0.0" })
      .mockResolvedValueOnce({
        result: { success: false, error: "boom", errorCode: "STAGING_FAILED" },
        targetVersion: "1.0.0",
      })
    const { hook, applyPreset } = setup()
    act(() =>
      hook.result.current.flow.askToInstallForPreset({
        presetId: "workshop",
        presetLabel: "Workshop",
        missingModules: [creative, secondPlugin],
      }),
    )
    await act(() => hook.result.current.flow.downloadAllMissing())

    expect(hook.result.current.flow.installError).toBe(installFailureText("STAGING_FAILED"))
    expect(hook.result.current.installed.has("amby.creative")).toBe(true)
    expect(hook.result.current.installed.has("second-plugin")).toBe(false)
    expect(hook.result.current.flow.missingPresetModalOpen).toBe(true)
    expect(applyPreset).not.toHaveBeenCalled()
  })

  it("closing the preset dialog forgets the target", () => {
    const { hook } = setup()
    act(() =>
      hook.result.current.flow.askToInstallForPreset({
        presetId: "workshop",
        presetLabel: "Workshop",
        missingModules: [creative],
      }),
    )
    act(() => hook.result.current.flow.onMissingPresetOpenChange(false))
    expect(hook.result.current.flow.missingPresetModalOpen).toBe(false)
    expect(hook.result.current.flow.pendingPresetTarget).toBeNull()
  })

  it("downloads plugins through installCatalogModule in packaged mode when applying a preset", async () => {
    mocks.packaged = true
    const { hook, applyPreset } = setup()
    act(() =>
      hook.result.current.flow.askToInstallForPreset({
        presetId: "workshop",
        presetLabel: "Workshop",
        missingModules: [creative],
      }),
    )
    await act(() => hook.result.current.flow.downloadAllMissing())

    expect(mocks.install).toHaveBeenCalledWith("amby.creative")
    expect(mocks.installBundled).not.toHaveBeenCalled()
    expect(hook.result.current.installed.has("amby.creative")).toBe(true)
    expect(applyPreset).toHaveBeenCalledWith("workshop")
  })
})
