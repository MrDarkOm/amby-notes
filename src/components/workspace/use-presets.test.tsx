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
const pluginControls = vi.hoisted(() => ({ packaged: false }))
const notifyNeedsDownload = vi.hoisted(() => vi.fn())
vi.mock("@/lib/modules/package-manager/controls", async (original) => ({
  ...(await original<typeof import("@/lib/modules/package-manager/controls")>()),
  isPackagedPluginInstall: () => pluginControls.packaged,
}))
vi.mock("@/lib/modules/host/plugin-download-notice", async (original) => ({
  ...(await original<typeof import("@/lib/modules/host/plugin-download-notice")>()),
  maybeNotifyPluginNeedsDownload: notifyNeedsDownload,
}))
vi.mock("@/lib/modules", async (original) => {
  const actual = await original<typeof import("@/lib/modules")>()
  return {
    ...actual,
    getInstalledModuleIds: vi.fn(),
    getPluginIdsNeedingDownload: vi.fn().mockResolvedValue(new Set()),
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
  pluginControls.packaged = false
  vi.mocked(modules.getPluginIdsNeedingDownload).mockResolvedValue(new Set())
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
    // Preserves the not-yet-downloaded plugin when toggling another module or saving.
    await act(async () => {
      await result.current.setModuleEnabled("links", true, { vault: "/vault" })
    })
    expect(config.saveWorkspaceConfigPatch).toHaveBeenCalledWith(
      expect.objectContaining({
        enabledModules: expect.arrayContaining(["amby.tags", "amby.links", "amby.creative"]),
        customPresets: [
          expect.objectContaining({
            id: custom.id,
            activeModules: expect.arrayContaining(["tags", "links", "creative"]),
          }),
        ],
      }),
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
    expect(config.saveWorkspaceConfigPatch).toHaveBeenCalledWith(
      expect.objectContaining({
        customPresets: [{ ...custom, activeModules: ["tags"] }, other],
      }),
    )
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

  describe("resetting the running preset to a starting set", () => {
    const other = { ...custom, id: "custom-2", label: "Other" }
    async function openMine() {
      vi.mocked(config.loadLayout).mockResolvedValue({
        activePresetId: "custom-1",
        buttons: [
          { defId: "tags", side: "right", order: 0 },
          { defId: "files", side: "right", order: 1 },
          { defId: "ai", side: "left", order: 2 },
        ],
      } as never)
      vi.mocked(config.loadWorkspaceConfig).mockResolvedValue({
        customPresets: [custom, other],
        layout: { activePresetId: "custom-1" },
        enabledModules: ["amby.tags", "amby.ai", "amby.graph"],
      } as never)
      const { result } = renderHook(() => usePresets("/vault"))
      await waitFor(() => expect(result.current.activeModules).toEqual(["tags", "ai", "graph"]))
      return result
    }
    const shown = (result: Awaited<ReturnType<typeof openMine>>) =>
      result.current.activityButtons.filter((b) => !b.hidden).map((b) => b.defId)
    const saved = () =>
      vi
        .mocked(config.saveWorkspaceConfigPatch)
        .mock.calls.map(([patch]) => patch)
        .filter((patch) => patch.customPresets)
        .slice(-1)[0]

    it("puts only the dock back and leaves the modules as they are", async () => {
      const result = await openMine()
      await act(async () => {
        expect(await result.current.resetPresetTo("standard", "layout", { vault: "/vault" })).toBe(
          true,
        )
      })
      expect(result.current.activeModules).toEqual(["tags", "ai", "graph"])
      const place = (id: string) =>
        result.current.activityButtons.find((button) => button.defId === id)
      expect(place("files")).toMatchObject({ side: "left", order: 0 })
      expect(place("tags")).toMatchObject({ side: "left" })
      expect(place("ai")).toMatchObject({ side: "right" })
      // Help and the notices stand at the bottom of the right dock, the other actions on the left.
      expect(place("help")).toMatchObject({ side: "right" })
      expect(place("notices")).toMatchObject({ side: "right" })
      expect(place("settings")).toMatchObject({ side: "left" })
      expect(result.current.modified).toBe(false)
    })

    it("hides the buttons a set does not have when its modules stay on", async () => {
      const result = await openMine()
      await act(async () => {
        await result.current.resetPresetTo("minimal", "layout", { vault: "/vault" })
      })
      expect(result.current.activeModules).toEqual(["tags", "ai", "graph"])
      expect(shown(result)).toEqual(expect.arrayContaining(["files", "archive", "settings"]))
      expect(shown(result)).not.toContain("tags")
      expect(shown(result)).not.toContain("ai")
      // They are hidden, not lost: the dock menu can show them again.
      expect(result.current.activityButtons.find((b) => b.defId === "tags")?.hidden).toBe(true)
      expect(result.current.activeBySide).toEqual({ left: "files", right: "info" })
    })

    it("never hides the button of a plugin that is on, and shows that of a module switched on", async () => {
      const result = await openMine()
      const ctx = { vault: "/vault" }
      await act(async () => {
        await result.current.setModuleEnabled("creative", true, ctx)
      })
      for (const set of ["standard", "minimal"] as const) {
        await act(async () => {
          await result.current.resetPresetTo(set, "layout", ctx)
        })
        expect(shown(result)).toContain("creative")
      }
      expect(shown(result)).not.toContain("tags")
      await act(async () => {
        await result.current.setModuleEnabled("tags", false, ctx)
      })
      await act(async () => {
        await result.current.setModuleEnabled("tags", true, ctx)
      })
      expect(shown(result)).toContain("tags")
    })

    it("takes the modules of the set too, and saves only the running preset", async () => {
      const result = await openMine()
      await act(async () => {
        await result.current.resetPresetTo("minimal", "all", { vault: "/vault" })
      })
      expect(result.current.activeModules).toEqual([])
      expect(result.current.activityButtons.map((b) => b.defId)).not.toContain("tags")
      expect(result.current.activePresetId).toBe("custom-1")
      expect(modules.moduleHost.syncWithWorkspace).toHaveBeenLastCalledWith([], "/vault")
      const patch = saved()
      expect(patch).toMatchObject({ enabledModules: [], profile: { id: "minimal" } })
      expect(patch?.customPresets?.[0]).toMatchObject({
        id: "custom-1",
        label: "Mine",
        activeModules: [],
      })
      expect(patch?.customPresets?.[1]).toEqual(other)
    })

    it("asks for the plugin a set needs and keeps it in the preset", async () => {
      pluginControls.packaged = true
      vi.mocked(modules.getInstalledModuleIds).mockResolvedValue(
        new Set([...everything].filter((id) => id !== "amby.creative")),
      )
      const result = await openMine()
      await act(async () => {
        await result.current.resetPresetTo("writer", "all", { vault: "/vault" })
      })
      expect(result.current.activeModules).not.toContain("creative")
      expect(result.current.activeModules).toContain("databases")
      expect(saved()?.enabledModules).toContain("amby.creative")
      expect(saved()?.customPresets?.[0].activeModules).toContain("creative")
      expect(notifyNeedsDownload).toHaveBeenCalledWith("amby.creative", expect.anything())
    })
  })

  it("treats Writer's Workshop as a needs-download plugin in a packaged build without crashing or dropping it", async () => {
    pluginControls.packaged = true
    const builtinWriterIds = modules.WRITER_MODULES.filter((id) => id !== "amby.creative")
    const builtinWriterShort = builtinWriterIds.map(modules.toShortModuleId)
    const writerPreset = {
      id: "custom-writer",
      label: "My preset",
      builtin: false,
      locked: false,
      activeModules: modules.WRITER_MODULES.map(modules.toShortModuleId),
      layout: [],
      activeBySide: { left: "files" as const, right: "info" as const },
    }
    vi.mocked(modules.getInstalledModuleIds).mockResolvedValue(
      new Set([...builtinWriterIds, "amby.ai"]),
    )
    vi.mocked(modules.isModuleInstalled).mockImplementation(async (id) => id !== "creative")
    vi.mocked(config.loadLayout).mockResolvedValue({ activePresetId: writerPreset.id } as never)
    vi.mocked(config.loadWorkspaceConfig).mockResolvedValue({
      customPresets: [writerPreset],
      layout: { activePresetId: writerPreset.id },
      enabledModules: [...modules.WRITER_MODULES],
    } as never)

    const { result } = renderHook(() => usePresets("/vault"))
    await waitFor(() => expect(result.current.activePresetId).toBe(writerPreset.id))

    expect(result.current.activeModules).toEqual(builtinWriterShort)
    expect(result.current.modified).toBe(false)
    expect(modules.moduleHost.syncWithWorkspace).toHaveBeenCalledWith(builtinWriterShort, "/vault")
    await waitFor(() =>
      expect(notifyNeedsDownload).toHaveBeenCalledWith(
        "amby.creative",
        expect.objectContaining({ onInstalled: expect.any(Function) }),
      ),
    )

    // Toggling an unrelated built-in module keeps amby.creative in the Writer preset & workspace.
    await act(async () => {
      await result.current.setModuleEnabled("ai", true, { vault: "/vault" })
    })
    expect(config.saveWorkspaceConfigPatch).toHaveBeenCalledWith(
      expect.objectContaining({
        enabledModules: expect.arrayContaining([...modules.WRITER_MODULES, "amby.ai"]),
        customPresets: [
          expect.objectContaining({
            id: writerPreset.id,
            activeModules: expect.arrayContaining([
              ...modules.WRITER_MODULES.map(modules.toShortModuleId),
              "ai",
            ]),
          }),
        ],
      }),
    )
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
