// @vitest-environment happy-dom
import { renderHook, waitFor, act } from "@testing-library/react"
import { ListTree } from "lucide-react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import "@/lib/i18n"
import { moduleHost as realModuleHost } from "@/lib/modules/host"
import { usePresets } from "./use-presets"
import * as config from "./app-config"

vi.mock("./app-config", async (original) => ({
  ...(await original<typeof import("./app-config")>()),
  loadSettings: vi.fn(),
  loadLayout: vi.fn(),
  loadWorkspaceConfig: vi.fn(),
  saveLayout: vi.fn().mockResolvedValue(undefined),
  saveSettingsPatch: vi.fn().mockResolvedValue(undefined),
  saveWorkspaceActivePreset: vi.fn().mockResolvedValue(undefined),
  saveWorkspaceConfigPatch: vi.fn().mockResolvedValue(undefined),
}))
vi.mock("@/lib/modules", async (original) => {
  const actual = await original<typeof import("@/lib/modules")>()
  return {
    ...actual,
    getInstalledModuleIds: vi.fn(),
    isModuleInstalled: vi.fn().mockResolvedValue(true),
    moduleHost: Object.assign(Object.create(actual.moduleHost), {
      syncWithWorkspace: vi.fn().mockResolvedValue(undefined),
    }),
  }
})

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
  vi.mocked(modules.isModuleInstalled).mockResolvedValue(true)
  vi.mocked(config.loadSettings).mockResolvedValue({ panelScope: "global" } as never)
  vi.mocked(modules.getInstalledModuleIds).mockResolvedValue(everything)
})

const TEST_DOCK_PLUGIN_ID = "amby.test-dock-presets"

function registerDynamicDockPanel(initialVisible: boolean) {
  let visible = initialVisible
  const listeners = new Set<() => void>()
  realModuleHost.panels.register(
    {
      id: "creativeTree",
      labelKey: "filesPanel.sectionFiles",
      icon: ListTree,
      kind: "view",
      legacyIds: ["creative"],
      isDockVisible: () => visible,
      subscribeVisibility: (listener) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
      render: () => null,
    },
    TEST_DOCK_PLUGIN_ID,
  )
  return (next: boolean) => {
    visible = next
    for (const listener of listeners) listener()
  }
}

afterEach(async () => {
  realModuleHost.panels.unregisterAllForModule(TEST_DOCK_PLUGIN_ID)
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

  it("keeps an uninstalled Workshop inactive from saved workspace settings and presets", async () => {
    vi.mocked(modules.getInstalledModuleIds).mockResolvedValue(new Set(["amby.tags"]))
    vi.mocked(modules.isModuleInstalled).mockImplementation(async (id) => id !== "creative")
    vi.mocked(config.loadLayout).mockResolvedValue({ activePresetId: "standard" } as never)
    vi.mocked(config.loadWorkspaceConfig).mockResolvedValue({
      customPresets: [custom],
      layout: { activePresetId: custom.id },
      enabledModules: ["amby.tags", "amby.creative"],
    } as never)
    const { result } = renderHook(() => usePresets("/vault"))
    await waitFor(() => expect(result.current.activePresetId).toBe(custom.id))
    expect(result.current.activeModules).toEqual(["tags"])
    await act(async () => {
      await result.current.switchPreset(custom.id, { vault: "/vault" })
      expect(await result.current.setModuleEnabled("creative", true, { vault: "/vault" })).toBe(
        false,
      )
    })
    expect(result.current.activeModules).toEqual(["tags"])
    expect(result.current.activityButtons.map(({ defId }) => defId)).not.toContain("creative")
    expect(modules.moduleHost.syncWithWorkspace).toHaveBeenLastCalledWith(["tags"], "/vault")
    // Preserves the not-yet-downloaded plugin in workspace.json so the user does not silently lose it.
    expect(config.saveWorkspaceActivePreset).toHaveBeenCalledWith(
      custom.id,
      expect.arrayContaining(["amby.tags", "amby.creative"]),
    )
  })

  it("remembers a plugin switch in the active custom preset and preserves other presets", async () => {
    const other = { ...custom, id: "another" }
    vi.mocked(config.loadLayout).mockResolvedValue({ activePresetId: "standard" } as never)
    vi.mocked(config.loadWorkspaceConfig).mockResolvedValue({
      customPresets: [custom, other],
      layout: { activePresetId: custom.id },
      enabledModules: ["amby.tags", "amby.creative"],
    } as never)
    const { result } = renderHook(() => usePresets("/vault"))
    await waitFor(() => expect(result.current.activePresetId).toBe(custom.id))
    await act(async () => {
      await result.current.setModuleEnabled("creative", false, { vault: "/vault" }, true)
    })
    expect(config.saveWorkspaceConfigPatch).toHaveBeenCalledWith({
      customPresets: [{ ...custom, activeModules: ["tags"] }, other],
    })
  })

  it("shows the info panel, not a second file panel, where the right dock held the workshop", async () => {
    vi.mocked(config.loadLayout).mockResolvedValue({
      activePresetId: "standard",
      activeBySide: { left: "tags", right: "creative" },
    } as never)
    vi.mocked(config.loadWorkspaceConfig).mockResolvedValue({
      customPresets: [],
      layout: {},
      enabledModules: undefined,
    } as never)
    const { result } = renderHook(() => usePresets("/vault"))
    await waitFor(() => expect(result.current.activeBySide.left).toBe("tags"))
    expect(result.current.activeBySide.right).toBe("info")
  })

  it('maps a saved "creative" side panel to the contributed panel when its dock visibility is on', async () => {
    registerDynamicDockPanel(true)
    vi.mocked(config.loadLayout).mockResolvedValue({
      activePresetId: "standard",
      activeBySide: { left: "creative", right: "info" },
    } as never)
    vi.mocked(config.loadWorkspaceConfig).mockResolvedValue({
      customPresets: [],
      layout: {},
      enabledModules: undefined,
    } as never)
    const { result } = renderHook(() => usePresets("/vault"))
    await waitFor(() => expect(result.current.activeBySide.left).toBe("creativeTree"))
  })

  it("maps a saved tree panel to files when no dock panel is visible", async () => {
    vi.mocked(config.loadLayout).mockResolvedValue({
      activePresetId: "standard",
      activeBySide: { left: "creativeTree", right: "info" },
    } as never)
    vi.mocked(config.loadWorkspaceConfig).mockResolvedValue({
      customPresets: [],
      layout: {},
      enabledModules: undefined,
    } as never)
    const { result } = renderHook(() => usePresets("/vault"))
    await waitFor(() => expect(result.current.activeBySide.left).toBe("files"))
  })

  it("keeps the contributed panel in the dock while visible and drops it when hidden", async () => {
    const setVisible = registerDynamicDockPanel(true)
    vi.mocked(config.loadLayout).mockResolvedValue({
      activePresetId: "standard",
      activeBySide: { left: "creativeTree", right: "info" },
    } as never)
    vi.mocked(config.loadWorkspaceConfig).mockResolvedValue({
      customPresets: [],
      layout: {},
      enabledModules: undefined,
    } as never)
    const { result } = renderHook(() => usePresets("/vault"))
    await waitFor(() => expect(result.current.activeBySide.left).toBe("creativeTree"))
    expect(result.current.activeBySide.right).toBe("info")
    act(() => setVisible(false))
    await waitFor(() => expect(result.current.activeBySide.left).toBe("files"))
  })

  it("does not show the same panel in both docks", async () => {
    vi.mocked(config.loadLayout).mockResolvedValue({
      activePresetId: "standard",
      activeBySide: { left: "files", right: "files" },
    } as never)
    vi.mocked(config.loadWorkspaceConfig).mockResolvedValue({
      customPresets: [],
      layout: {},
      enabledModules: undefined,
    } as never)
    const { result } = renderHook(() => usePresets("/vault"))
    await waitFor(() => expect(result.current.activeBySide.right).toBeNull())
    expect(result.current.activeBySide.left).toBe("files")
  })

  it("mirrors the running preset into the vault file", async () => {
    vi.mocked(config.loadLayout).mockResolvedValue({ activePresetId: "standard" } as never)
    vi.mocked(config.loadWorkspaceConfig).mockResolvedValue({
      customPresets: [],
      layout: {},
      enabledModules: undefined,
    } as never)
    renderHook(() => usePresets("/vault"))
    await waitFor(() =>
      expect(config.saveWorkspaceActivePreset).toHaveBeenCalledWith("standard", expect.any(Array)),
    )
  })

  it("takes a preset the settings window chose, with the vault's current presets", async () => {
    vi.mocked(config.loadLayout).mockResolvedValue({ activePresetId: "standard" } as never)
    const workspace = { customPresets: [] as unknown[], layout: {}, enabledModules: undefined }
    vi.mocked(config.loadWorkspaceConfig).mockResolvedValue(workspace as never)
    const { result } = renderHook(() => usePresets("/vault"))
    await waitFor(() => expect(result.current.activePresetId).toBe("standard"))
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
    await waitFor(() => expect(result.current.activePresetId).toBe("standard"))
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
