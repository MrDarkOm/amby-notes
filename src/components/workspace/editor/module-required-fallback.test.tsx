// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import i18n from "@/lib/i18n"
import { ModuleRequiredFallback, PluginRequiredFallback } from "./module-required-fallback"

const mocks = vi.hoisted(() => ({
  loadGlobalModulesRegistry: vi.fn(),
  installPluginPackage: vi.fn(),
  isModuleFailed: vi.fn(),
  isModuleActive: vi.fn(),
  activateModule: vi.fn(),
  releaseFromQuarantine: vi.fn(),
  packaged: true,
}))

vi.mock("@/lib/modules/global-registry", () => ({
  loadGlobalModulesRegistry: mocks.loadGlobalModulesRegistry,
}))

vi.mock("@/lib/modules/package-manager/controls", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/modules/package-manager/controls")>()),
  isPackagedPluginInstall: () => mocks.packaged,
}))

vi.mock("@/lib/modules/package-manager/install-plugin-package", () => ({
  installPluginPackage: mocks.installPluginPackage,
}))

vi.mock("@/lib/modules/host/module-host", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/modules/host/module-host")>()
  return {
    ...actual,
    moduleHost: {
      isModuleFailed: mocks.isModuleFailed,
      isModuleActive: mocks.isModuleActive,
      activateModule: mocks.activateModule,
      quarantine: {
        releaseFromQuarantine: mocks.releaseFromQuarantine,
      },
    },
  }
})

beforeEach(async () => {
  await i18n.changeLanguage("ru")
  mocks.packaged = true
  mocks.loadGlobalModulesRegistry.mockReset()
  mocks.installPluginPackage.mockReset()
  mocks.isModuleFailed.mockReset().mockReturnValue(false)
  mocks.isModuleActive.mockReset().mockReturnValue(false)
  mocks.activateModule.mockReset().mockResolvedValue(true)
  mocks.releaseFromQuarantine.mockReset()
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe("ModuleRequiredFallback", () => {
  it("uses module wording for a built-in feature", () => {
    render(
      <ModuleRequiredFallback
        moduleId="amby.canvas"
        moduleName="Canvas"
        onEnableModule={vi.fn()}
      />,
    )

    expect(
      screen.getByRole("heading", { name: "Для этого файла требуется модуль «Canvas»" }),
    ).toBeTruthy()
    expect(screen.getByRole("button", { name: "Включить модуль" })).toBeTruthy()
  })

  it("shows Install button when plugin is missing or needs download, preserving source toggle and file guarantee", () => {
    const onInstall = vi.fn()
    render(
      <ModuleRequiredFallback
        moduleId="amby.creative"
        moduleName="Творческая мастерская"
        pluginState="needs-download"
        rawContent='{"workshopId":"w1"}'
        onInstallModule={onInstall}
      />,
    )

    expect(
      screen.getByRole("heading", {
        name: "Для этого файла требуется плагин «Творческая мастерская»",
      }),
    ).toBeTruthy()
    expect(screen.getByText(/Гарантия сохранности/)).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Установить" }))
    expect(onInstall).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole("button", { name: "Исходный текст" }))
    expect(screen.getByText('{"workshopId":"w1"}')).toBeTruthy()
  })

  it("shows Enable button when plugin is installed but off", () => {
    const onEnable = vi.fn()
    render(
      <ModuleRequiredFallback
        moduleId="amby.creative"
        moduleName="Творческая мастерская"
        pluginState="disabled"
        rawContent='{"storyId":"s1"}'
        onEnableModule={onEnable}
      />,
    )

    fireEvent.click(screen.getByRole("button", { name: "Включить" }))
    expect(onEnable).toHaveBeenCalledTimes(1)
    expect(screen.getByRole("button", { name: "Исходный текст" })).toBeTruthy()
    expect(screen.getByText(/Гарантия сохранности/)).toBeTruthy()
  })

  it("shows Install button when plugin failed to load", () => {
    const onInstall = vi.fn()
    render(
      <ModuleRequiredFallback
        moduleId="amby.creative"
        moduleName="Творческая мастерская"
        pluginState="failed"
        onInstallModule={onInstall}
      />,
    )

    expect(screen.getByText(/Творческая мастерская/)).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Установить" }))
    expect(onInstall).toHaveBeenCalledTimes(1)
  })
})

describe("PluginRequiredFallback", () => {
  it("offers Install when Workshop needs download and runs install flow then enables", async () => {
    mocks.loadGlobalModulesRegistry.mockResolvedValue({
      schemaVersion: 1,
      installed: {
        "amby.creative": {
          id: "amby.creative",
          version: "1.0.0",
          activeVersion: "1.0.0",
          signatureStatus: "signed",
          source: "builtin",
          installedAt: 1,
          needsDownload: true,
        },
      },
      uninstalled: [],
    })
    mocks.installPluginPackage.mockResolvedValue({ ok: true })
    const onEnable = vi.fn().mockResolvedValue(true)

    render(
      <PluginRequiredFallback
        moduleId="amby.creative"
        moduleName="Творческая мастерская"
        vault="/vault"
        onEnableModule={onEnable}
      />,
    )

    const button = await screen.findByRole("button", { name: "Установить" })
    expect(
      screen.getByRole("heading", {
        name: "Для этого файла требуется плагин «Творческая мастерская»",
      }),
    ).toBeTruthy()
    fireEvent.click(button)

    await waitFor(() => expect(mocks.installPluginPackage).toHaveBeenCalledWith("amby.creative"))
    expect(onEnable).toHaveBeenCalledTimes(1)
  })

  it("offers Enable when Workshop is installed via catalog and simply turned off", async () => {
    mocks.loadGlobalModulesRegistry.mockResolvedValue({
      schemaVersion: 1,
      installed: {
        "amby.creative": {
          id: "amby.creative",
          version: "0.1.10",
          activeVersion: "0.1.10",
          signatureStatus: "signed",
          source: "catalog",
          installedAt: 1,
        },
      },
      uninstalled: [],
    })
    const onEnable = vi.fn().mockResolvedValue(true)

    render(
      <PluginRequiredFallback
        moduleId="amby.creative"
        moduleName="Творческая мастерская"
        vault="/vault"
        onEnableModule={onEnable}
      />,
    )

    const button = await screen.findByRole("button", { name: "Включить" })
    fireEvent.click(button)

    expect(mocks.installPluginPackage).not.toHaveBeenCalled()
    expect(onEnable).toHaveBeenCalledTimes(1)
  })

  it("offers Install and shows localized error text when Workshop failed to load", async () => {
    mocks.isModuleFailed.mockReturnValue(true)
    mocks.loadGlobalModulesRegistry.mockResolvedValue({
      schemaVersion: 1,
      installed: {
        "amby.creative": {
          id: "amby.creative",
          version: "0.1.10",
          activeVersion: "0.1.10",
          signatureStatus: "signed",
          source: "catalog",
          installedAt: 1,
        },
      },
      uninstalled: [],
    })
    mocks.installPluginPackage.mockResolvedValue({
      ok: false,
      errorText: "Не удалось проверить подпись пакета.",
    })
    const onEnable = vi.fn().mockResolvedValue(true)

    render(
      <PluginRequiredFallback
        moduleId="amby.creative"
        moduleName="Творческая мастерская"
        vault="/vault"
        onEnableModule={onEnable}
      />,
    )

    const button = await screen.findByRole("button", { name: "Установить" })
    fireEvent.click(button)

    expect(await screen.findByText("Не удалось проверить подпись пакета.")).toBeTruthy()
    expect(onEnable).not.toHaveBeenCalled()
  })

  it("installs the plugin the page belongs to and shows the stored text", async () => {
    mocks.loadGlobalModulesRegistry.mockResolvedValue({
      schemaVersion: 1,
      installed: {},
      uninstalled: [],
    })
    mocks.installPluginPackage.mockResolvedValue({ ok: true })
    const onEnable = vi.fn().mockResolvedValue(true)

    render(
      <PluginRequiredFallback
        moduleId="amby.excalidraw"
        moduleName="Набросок"
        vault="/vault"
        rawContent={'{"type":"excalidraw"}'}
        onEnableModule={onEnable}
      />,
    )

    fireEvent.click(await screen.findByRole("button", { name: "Установить" }))
    await waitFor(() => expect(onEnable).toHaveBeenCalledTimes(1))
    expect(mocks.installPluginPackage).toHaveBeenCalledWith("amby.excalidraw")
    fireEvent.click(screen.getByRole("button", { name: "Исходный текст" }))
    expect(screen.getByText('{"type":"excalidraw"}')).toBeTruthy()
  })
})
