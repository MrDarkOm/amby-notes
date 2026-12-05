// @vitest-environment happy-dom
import { renderHook, waitFor, act } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import "@/lib/i18n"
import { usePresets } from "./use-presets"
import * as config from "./app-config"

vi.mock("./app-config", async (original) => ({
  ...(await original<typeof import("./app-config")>()),
  loadSettings: vi.fn(),
  loadLayout: vi.fn(),
  loadWorkspaceConfig: vi.fn(),
  readExistingWorkspaceConfig: vi.fn(),
  saveLayout: vi.fn().mockResolvedValue(undefined),
  saveSettingsPatch: vi.fn().mockResolvedValue(undefined),
  saveWorkspaceActivePreset: vi.fn().mockResolvedValue(undefined),
  saveWorkspaceConfigPatch: vi.fn().mockResolvedValue(undefined),
}))
let refreshConfig: (() => Promise<void>) | undefined
vi.mock("./workspace-config-events", () => ({
  onWorkspaceConfigChanged: (reload: () => Promise<void>) => {
    refreshConfig = reload
    return () => {
      refreshConfig = undefined
    }
  },
  onPresetMigrationRequested: () => () => undefined,
}))
vi.mock("@/lib/modules", async (original) => ({
  ...(await original<typeof import("@/lib/modules")>()),
  getInstalledModuleIds: vi.fn(),
  isModuleInstalled: vi.fn().mockResolvedValue(true),
  moduleHost: { syncWithWorkspace: vi.fn().mockResolvedValue(undefined) },
}))

import * as modules from "@/lib/modules"

const custom = {
  id: "custom-1",
  label: "Mine",
  activeModules: ["tags", "creative"],
  layout: [],
  activeBySide: { left: "files" as const, right: null },
}
const everything = new Set(
  [
    "tags",
    "favorites",
    "databases",
    "history",
    "links",
    "graph",
    "ai",
    "excalidraw",
    "creative",
    "supernotes",
  ].map((id) => `amby.${id}`),
)

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(config.loadSettings).mockResolvedValue({ panelScope: "global" } as never)
  vi.mocked(modules.getInstalledModuleIds).mockResolvedValue(everything)
})

describe("usePresets", () => {
  it("runs the preset the vault file names, not an older one left in the global layout", async () => {
    // The settings window records its choice in the vault file; the global layout still says Standard.
    vi.mocked(config.loadLayout).mockResolvedValue({
      activePresetId: "standard",
      activeModules: ["tags"],
      buttons: null,
      activeBySide: null,
    } as never)
    vi.mocked(config.loadWorkspaceConfig).mockResolvedValue({
      customPresets: [custom],
      layout: { activePresetId: "custom-1" },
      enabledModules: ["amby.tags", "amby.creative"],
    } as never)
    const { result } = renderHook(() => usePresets("/vault"))
    await waitFor(() => expect(result.current.activePresetId).toBe("custom-1"))
    expect(result.current.activeModules).toEqual(["tags", "creative"])
  })

  it("gives a vault that still names a built-in a preset of its own, and mirrors it", async () => {
    vi.mocked(config.loadLayout).mockResolvedValue({ activePresetId: "standard" } as never)
    vi.mocked(config.loadWorkspaceConfig).mockResolvedValue({
      customPresets: [],
      layout: {},
      enabledModules: undefined,
    } as never)
    const { result } = renderHook(() => usePresets("/vault"))
    await waitFor(() => expect(result.current.activePresetId).toMatch(/^custom-\d+$/))
    const ownId = result.current.activePresetId
    expect(result.current.presets.map((preset) => preset.id)).toEqual([ownId])
    expect(result.current.canSaveActive).toBe(true)
    expect(config.saveWorkspaceConfigPatch).toHaveBeenCalledWith({
      customPresets: [expect.objectContaining({ id: ownId, layout: [] })],
    })
    await waitFor(() =>
      expect(config.saveWorkspaceActivePreset).toHaveBeenCalledWith(ownId, expect.any(Array)),
    )
    // The dock is the standard one, limited to the modules the vault runs.
    expect(result.current.activityButtons.map((button) => button.defId)).toContain("tags")
  })

  it("reuses the person's preset with the same modules instead of making another", async () => {
    vi.mocked(config.loadLayout).mockResolvedValue({ activePresetId: "standard" } as never)
    vi.mocked(config.loadWorkspaceConfig).mockResolvedValue({
      customPresets: [custom],
      layout: { activePresetId: "simple" },
      enabledModules: ["amby.creative", "amby.tags"],
    } as never)
    const { result } = renderHook(() => usePresets("/vault"))
    await waitFor(() => expect(result.current.activePresetId).toBe("custom-1"))
    expect(config.saveWorkspaceConfigPatch).not.toHaveBeenCalledWith(
      expect.objectContaining({ customPresets: expect.anything() }),
    )
  })

  it("updates My preset directly when module switches run, without racing concurrent switches", async () => {
    vi.mocked(config.loadLayout).mockResolvedValue({ activePresetId: "custom-1" } as never)
    vi.mocked(config.loadWorkspaceConfig).mockResolvedValue({
      customPresets: [custom],
      layout: { activePresetId: "custom-1" },
      enabledModules: ["amby.tags", "amby.creative"],
    } as never)
    const { result } = renderHook(() => usePresets("/vault"))
    await waitFor(() => expect(result.current.activePresetId).toBe("custom-1"))
    await act(async () => {
      await Promise.all([
        result.current.setModuleEnabled("links", true, { vault: "/vault" }),
        result.current.setModuleEnabled("creative", false, { vault: "/vault" }),
      ])
    })
    expect(result.current.activeModules).toEqual(["tags", "links"])
    expect(result.current.presets[0].activeModules).toEqual(["tags", "links"])
    expect(config.saveWorkspaceConfigPatch).toHaveBeenCalledWith(
      expect.objectContaining({
        customPresets: [
          expect.objectContaining({ id: "custom-1", activeModules: ["tags", "links"] }),
        ],
        enabledModules: ["amby.tags", "amby.links"],
      }),
    )
  })

  it("takes a preset the settings window chose, with the vault's current presets", async () => {
    vi.mocked(config.loadLayout).mockResolvedValue({ activePresetId: "standard" } as never)
    const workspace = { customPresets: [] as unknown[], layout: {}, enabledModules: undefined }
    vi.mocked(config.loadWorkspaceConfig).mockResolvedValue(workspace as never)
    const { result } = renderHook(() => usePresets("/vault"))
    await waitFor(() => expect(result.current.activePresetId).toMatch(/^custom-\d+$/))
    workspace.customPresets = [custom]
    await act(async () => {
      await result.current.adoptPreset("custom-1")
    })
    expect(result.current.activePresetId).toBe("custom-1")
    expect(result.current.presets.some((preset) => preset.id === "custom-1")).toBe(true)
  })

  it("honors an explicit Supernotes switch-off when reopening a Standard workspace", async () => {
    vi.mocked(config.loadLayout).mockResolvedValue({ activePresetId: "standard" } as never)
    vi.mocked(config.loadWorkspaceConfig).mockResolvedValue({
      customPresets: [],
      layout: { activePresetId: "standard" },
      enabledModules: ["amby.tags"],
    } as never)
    const { result } = renderHook(() => usePresets("/vault"))
    await waitFor(() => expect(result.current.activeModules).toEqual(["tags"]))
  })

  it("keeps the docks when switching to a preset that stores no dock", async () => {
    vi.mocked(config.loadLayout).mockResolvedValue({ activePresetId: "standard" } as never)
    vi.mocked(config.loadWorkspaceConfig).mockResolvedValue({
      customPresets: [custom],
      layout: { activePresetId: "standard" },
      enabledModules: undefined,
    } as never)
    const { result } = renderHook(() => usePresets("/vault"))
    await waitFor(() => expect(result.current.activePresetId).toMatch(/^custom-\d{5,}$/))
    await act(async () => {
      await result.current.switchPreset("custom-1", { vault: "/vault" })
    })
    expect(result.current.activePresetId).toBe("custom-1")
    const ids = result.current.activityButtons.map((button) => button.defId)
    expect(ids).toEqual(expect.arrayContaining(["files", "tags", "settings"]))
    expect(ids).not.toContain("databases")
    expect(result.current.activeBySide.left).toBe("files")
  })
})

it("reloads an externally edited own preset and activates its modules without saving stale state", async () => {
  vi.mocked(config.loadLayout).mockResolvedValue({
    activePresetId: "custom-1",
    buttons: null,
    activeBySide: null,
  } as never)
  vi.mocked(config.loadWorkspaceConfig).mockResolvedValue({
    customPresets: [custom],
    layout: { activePresetId: "custom-1" },
    enabledModules: ["amby.tags"],
  } as never)
  const { result } = renderHook(() => usePresets("/vault"))
  await waitFor(() => expect(result.current.activeModules).toEqual(["tags"]))
  const external = { ...custom, label: "Edited", activeModules: ["databases", "creative"] }
  vi.mocked(config.readExistingWorkspaceConfig).mockResolvedValue({
    customPresets: [external],
    layout: { activePresetId: "custom-1" },
    enabledModules: ["amby.databases", "amby.creative"],
  } as never)
  vi.clearAllMocks()
  await act(async () => await refreshConfig?.())
  expect(result.current.activeModules).toEqual(["databases", "creative"])
  expect(result.current.presets[0]).toEqual(external)
  expect(result.current.activityButtons.map((button) => button.defId)).toContain("databases")
  expect(result.current.activityButtons.map((button) => button.defId)).not.toContain("tags")
  expect(modules.moduleHost.syncWithWorkspace).toHaveBeenCalledWith(
    ["databases", "creative"],
    "/vault",
  )
  expect(config.saveWorkspaceActivePreset).not.toHaveBeenCalled()
  expect(config.saveWorkspaceConfigPatch).not.toHaveBeenCalled()
  expect(config.saveLayout).not.toHaveBeenCalled()
})
