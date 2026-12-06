// @vitest-environment happy-dom
// MOD-06: what the module list does when built-in modules are toggled or a preset needs a plugin.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import i18n from "@/lib/i18n"
import { chooseOption } from "@/lib/test-utils/amby-select"
import { STANDARD_MODULES, toShortModuleId } from "@/lib/modules"
import { ModulesTab } from "./settings-modules"

const mocks = vi.hoisted(() => ({
  install: vi.fn(),
  catalog: vi.fn(),
  registry: vi.fn(),
  installPlugin: vi.fn(),
  save: vi.fn(),
  config: vi.fn(),
}))

vi.mock("../app-config", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../app-config")>()),
  loadSettings: vi.fn(async () => ({})),
  loadWorkspaceConfig: mocks.config,
  saveSettingsPatch: vi.fn(async () => {}),
  saveWorkspaceConfigPatch: mocks.save,
}))
vi.mock("@/lib/modules/global-registry", () => ({
  loadGlobalModulesRegistry: mocks.registry,
  installBundledPlugin: mocks.installPlugin,
}))
vi.mock("@/lib/modules/package-manager/catalog", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/modules/package-manager/catalog")>()),
  getCatalogModule: mocks.catalog,
}))
vi.mock("@/lib/modules/package-manager/installer", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/modules/package-manager/installer")>()),
  installFromRemoteUrl: mocks.install,
}))

function renderTab(overrides: { activeModules?: string[] } = {}) {
  const onModuleEnabledChange = vi.fn()
  const onPresetChange = vi.fn()
  render(
    <ModulesTab
      activeModules={overrides.activeModules ?? []}
      onModuleEnabledChange={onModuleEnabledChange}
      onPresetChange={onPresetChange}
      selectedId="tags"
      onSelectedChange={vi.fn()}
    />,
  )
  return { onModuleEnabledChange, onPresetChange }
}

async function ready() {
  await waitFor(() => expect(screen.getByRole("combobox", { name: "Module Presets" })).toBeTruthy())
}

beforeEach(async () => {
  await i18n.changeLanguage("en")
  mocks.catalog.mockReset().mockResolvedValue(null)
  mocks.install.mockReset().mockResolvedValue({ success: true, moduleId: "x" })
  mocks.installPlugin.mockReset().mockResolvedValue(true)
  mocks.registry.mockReset().mockResolvedValue({ installed: {} })
  mocks.save.mockReset().mockResolvedValue(undefined)
  mocks.config.mockReset().mockResolvedValue({
    customPresets: [
      { id: "mine", label: "Mine", builtin: false, locked: false, activeModules: [] },
    ],
    layout: { activePresetId: "mine" },
    profile: { id: "custom" },
  })
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe("MOD-06: built-in modules and preset plugin install dialogs", () => {
  it("built-in modules switch on directly without any install dialog", async () => {
    const { onModuleEnabledChange } = renderTab()
    await ready()
    fireEvent.click((await screen.findAllByRole("switch"))[0])

    await waitFor(() => expect(onModuleEnabledChange).toHaveBeenCalledTimes(1))
    expect(onModuleEnabledChange.mock.calls[0][1]).toBe(true)
    expect(mocks.install).not.toHaveBeenCalled()
    expect(mocks.installPlugin).not.toHaveBeenCalled()
  })

  it("switching to Standard applies immediately without downloading built-in modules", async () => {
    const { onPresetChange } = renderTab()
    await ready()
    await chooseOption("Module Presets", /Standard/)

    await waitFor(() => expect(onPresetChange).toHaveBeenCalledWith("standard"))
    expect(mocks.install).not.toHaveBeenCalled()
    expect(mocks.save).toHaveBeenCalledWith(
      expect.objectContaining({ profile: { id: "standard" } }),
    )
  })

  it("offers a local install when a preset needs the Workshop", async () => {
    mocks.config.mockResolvedValue({
      customPresets: [
        { id: "mine", label: "Mine", activeModules: [] },
        { id: "workshop", label: "Workshop", activeModules: ["creative"] },
      ],
      layout: { activePresetId: "mine" },
      profile: { id: "custom" },
    })
    const { onPresetChange, onModuleEnabledChange } = renderTab()
    await ready()
    expect(screen.queryByRole("switch", { name: "Creative Studio" })).toBeNull()
    await chooseOption("Module Presets", /Workshop/)
    fireEvent.click(await screen.findByRole("button", { name: "Install All" }))
    await waitFor(() => expect(onPresetChange).toHaveBeenCalledWith("workshop"))
    expect(mocks.installPlugin).toHaveBeenCalledWith("amby.creative")
    expect(mocks.install).not.toHaveBeenCalled()
    expect(onModuleEnabledChange).toHaveBeenCalledWith("creative", true)
  })

  it("cancel in the missing-plugins dialog applies nothing", async () => {
    mocks.config.mockResolvedValue({
      customPresets: [
        { id: "mine", label: "Mine", activeModules: [] },
        { id: "workshop", label: "Workshop", activeModules: ["creative"] },
      ],
      layout: { activePresetId: "mine" },
      profile: { id: "custom" },
    })
    const { onPresetChange } = renderTab()
    await ready()
    await chooseOption("Module Presets", /Workshop/)
    await screen.findByRole("button", { name: "Install All" })
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))

    await waitFor(() => expect(screen.queryByRole("button", { name: "Install All" })).toBeNull())
    expect(mocks.installPlugin).not.toHaveBeenCalled()
    expect(onPresetChange).not.toHaveBeenCalled()
  })

  it("a built-in preset asks for a custom copy before a module is switched", async () => {
    mocks.config.mockResolvedValue({
      customPresets: [],
      layout: { activePresetId: "standard" },
      profile: { id: "standard" },
    })
    const { onModuleEnabledChange, onPresetChange } = renderTab({
      activeModules: STANDARD_MODULES.map(toShortModuleId),
    })
    await ready()
    fireEvent.click((await screen.findAllByRole("switch"))[0])
    fireEvent.click(await screen.findByRole("button", { name: "Create Custom Preset" }))

    await waitFor(() => expect(onModuleEnabledChange).toHaveBeenCalledTimes(1))
    expect(onPresetChange.mock.calls[0][0]).toMatch(/^custom-/)
  })

  it("labels an uninstalled or not-downloaded plugin in a preset as Needs download and installs it", async () => {
    await i18n.changeLanguage("ru")
    mocks.registry.mockResolvedValue({
      installed: {
        "amby.creative": {
          id: "amby.creative",
          version: "1.0.0",
          activeVersion: "1.0.0",
          signatureStatus: "signed",
          source: "catalog",
          installedAt: 1,
          needsDownload: true,
        },
      },
    })
    mocks.config.mockResolvedValue({
      customPresets: [
        { id: "mine", label: "Мой", activeModules: [] },
        { id: "workshop", label: "Писательский", activeModules: ["creative"] },
      ],
      layout: { activePresetId: "mine" },
      profile: { id: "custom" },
    })

    const { onPresetChange, onModuleEnabledChange } = renderTab()
    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: "Пресеты модулей" })).toBeTruthy(),
    )
    await chooseOption("Пресеты модулей", /Писательский.*Нужно скачать/)

    expect(await screen.findByText("Нужно скачать")).toBeTruthy()
    fireEvent.click(await screen.findByRole("button", { name: "Установить всё" }))

    await waitFor(() => expect(onPresetChange).toHaveBeenCalledWith("workshop"))
    expect(mocks.installPlugin).toHaveBeenCalledWith("amby.creative")
    expect(onModuleEnabledChange).toHaveBeenCalledWith("creative", true)
  })

  it("shows Needs download and a Download button when the active preset names an uninstalled plugin", async () => {
    await i18n.changeLanguage("ru")
    mocks.registry.mockResolvedValue({ installed: {} })
    mocks.config.mockResolvedValue({
      customPresets: [{ id: "workshop", label: "Писательский", activeModules: ["creative"] }],
      layout: { activePresetId: "workshop" },
      profile: { id: "custom" },
    })

    const { onPresetChange, onModuleEnabledChange } = renderTab()
    expect(await screen.findByText("Нужно скачать")).toBeTruthy()
    fireEvent.click(await screen.findByRole("button", { name: "Скачать" }))
    fireEvent.click(await screen.findByRole("button", { name: "Установить всё" }))

    await waitFor(() => expect(onPresetChange).toHaveBeenCalledWith("workshop"))
    expect(mocks.installPlugin).toHaveBeenCalledWith("amby.creative")
    expect(onModuleEnabledChange).toHaveBeenCalledWith("creative", true)
  })
})
