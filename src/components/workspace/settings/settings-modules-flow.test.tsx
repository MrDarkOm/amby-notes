// @vitest-environment happy-dom
// MOD-06: what the module list does when built-in modules are toggled or a preset needs a plugin.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import i18n from "@/lib/i18n"
import { chooseOption } from "@/lib/test-utils/amby-select"
import { STANDARD_MODULES, toCanonicalModuleId, toShortModuleId } from "@/lib/modules"
import { ModulesTab } from "./settings-modules"

const mocks = vi.hoisted(() => ({
  install: vi.fn(),
  catalog: vi.fn(),
  registry: vi.fn(),
  installPlugin: vi.fn(),
  save: vi.fn(),
  config: vi.fn(),
  isTauri: vi.fn(() => false),
  windowLabel: "main",
}))

vi.mock("@/lib/storage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/storage")>()),
  isTauri: () => mocks.isTauri(),
}))
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({ label: mocks.windowLabel }),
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
  mocks.isTauri.mockReset().mockReturnValue(false)
  mocks.windowLabel = "main"
  mocks.catalog.mockReset().mockResolvedValue(null)
  mocks.install.mockReset().mockResolvedValue({ success: true, moduleId: "x" })
  mocks.installPlugin.mockReset().mockResolvedValue(true)
  mocks.registry.mockReset().mockResolvedValue({ installed: {} })
  mocks.save.mockReset().mockResolvedValue(undefined)
  mocks.config.mockReset().mockResolvedValue({
    customPresets: [
      { id: "mine", label: "Mine", builtin: false, locked: false, activeModules: [] },
      {
        id: "big",
        label: "Big",
        builtin: false,
        locked: false,
        activeModules: STANDARD_MODULES.map(toShortModuleId),
      },
    ],
    layout: { activePresetId: "mine" },
    profile: { id: "custom" },
  })
})
afterEach(() => {
  cleanup()
  vi.unstubAllEnvs()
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

  it("switching to a preset with only built-in modules applies immediately without downloading", async () => {
    const { onPresetChange } = renderTab()
    await ready()
    await chooseOption("Module Presets", /Big/)

    await waitFor(() => expect(onPresetChange).toHaveBeenCalledWith("big"))
    expect(mocks.install).not.toHaveBeenCalled()
    expect(mocks.save).toHaveBeenCalledWith(
      expect.objectContaining({
        profile: { id: "custom" },
        layout: expect.objectContaining({ activePresetId: "big" }),
      }),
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

  it("lists only the person's presets and edits My preset directly without prompts", async () => {
    mocks.config.mockResolvedValue({
      customPresets: [],
      layout: { activePresetId: "standard" },
      profile: { id: "standard" },
    })
    const all = Object.fromEntries(STANDARD_MODULES.map((id) => [toCanonicalModuleId(id), {}]))
    mocks.registry.mockResolvedValue({ installed: all })
    const { onModuleEnabledChange } = renderTab({
      activeModules: STANDARD_MODULES.map(toShortModuleId),
    })
    await ready()
    await waitFor(() =>
      expect(mocks.save).toHaveBeenCalledWith(
        expect.objectContaining({
          customPresets: [expect.objectContaining({ label: "My preset" })],
          layout: expect.objectContaining({ activePresetId: expect.stringMatching(/^custom-/) }),
        }),
      ),
    )
    expect(screen.queryByRole("option", { name: /Standard/ })).toBeNull()
    // A switch goes straight into the person's preset: no copy is asked for.
    fireEvent.click((await screen.findAllByRole("switch"))[0])

    await waitFor(() => expect(onModuleEnabledChange).toHaveBeenCalledTimes(1))
    expect(screen.queryByRole("button", { name: "Create Custom Preset" })).toBeNull()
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

  it("creating a preset from the Writer starting set prompts to install the Workshop plugin and applies it", async () => {
    const { onPresetChange, onModuleEnabledChange } = renderTab()
    await ready()

    // Open preset selector and click the "Create preset" action
    await chooseOption("Module Presets", "Create preset")

    fireEvent.change(await screen.findByPlaceholderText("My Preset"), {
      target: { value: "Novel" },
    })
    await chooseOption("Start from", /Writer/)
    fireEvent.click(screen.getByRole("button", { name: "Create" }))

    // Writer includes amby.creative, which is not installed: the missing-plugins dialog opens.
    expect(await screen.findByText("Needs download")).toBeTruthy()
    expect(screen.getByText("Creative Studio")).toBeTruthy()
    expect(onPresetChange).not.toHaveBeenCalled()

    fireEvent.click(await screen.findByRole("button", { name: "Install All" }))
    await waitFor(() =>
      expect(onPresetChange).toHaveBeenCalledWith(expect.stringMatching(/^custom-/)),
    )
    expect(mocks.installPlugin).toHaveBeenCalledWith("amby.creative")
    expect(onModuleEnabledChange).toHaveBeenCalledWith("creative", true)
  })

  it("shows the Browser module on macOS and Windows desktop main window and hides it on Linux and phones", async () => {
    mocks.isTauri.mockReturnValue(true)
    vi.stubEnv("AMBY_SHELL_PLATFORM", "darwin")
    const { onModuleEnabledChange } = renderTab()
    await ready()
    const macSwitch = screen.getByRole("switch", { name: "Browser" })
    fireEvent.click(macSwitch)
    await waitFor(() => expect(onModuleEnabledChange).toHaveBeenCalledWith("browser", true))

    cleanup()
    vi.stubEnv("AMBY_SHELL_PLATFORM", "windows")
    renderTab({ activeModules: ["amby.browser"] })
    await ready()
    expect(screen.getByRole("switch", { name: "Browser" }).getAttribute("aria-checked")).toBe(
      "true",
    )

    cleanup()
    mocks.windowLabel = "note-1"
    renderTab()
    await ready()
    expect(screen.queryByRole("switch", { name: "Browser" })).toBeNull()
    mocks.windowLabel = "main"

    cleanup()
    vi.stubEnv("AMBY_SHELL_PLATFORM", "linux")
    renderTab()
    await ready()
    expect(screen.queryByRole("switch", { name: "Browser" })).toBeNull()

    cleanup()
    vi.stubEnv("AMBY_SHELL_PLATFORM", "android")
    render(
      <ModulesTab
        compact
        activeModules={[]}
        onModuleEnabledChange={vi.fn()}
        selectedId="tags"
        onSelectedChange={vi.fn()}
      />,
    )
    await waitFor(() => expect(screen.getByRole("switch", { name: "Tags" })).toBeTruthy())
    expect(screen.queryByRole("switch", { name: "Browser" })).toBeNull()
  })
})
