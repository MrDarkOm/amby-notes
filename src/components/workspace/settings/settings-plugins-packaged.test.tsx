// @vitest-environment happy-dom
import { useState } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { ConfirmDialogHost } from "@/components/confirm-dialog-host"
import i18n from "@/lib/i18n"
import { installFailureText } from "@/lib/modules/package-manager/install-errors"
import { saveWorkspaceConfigPatch } from "../app-config"
import { PluginsTab } from "./settings-plugins"

const mocks = vi.hoisted(() => ({
  installCatalogModule: vi.fn(),
  uninstallModule: vi.fn(),
  loadGlobalModulesRegistry: vi.fn(),
  installBundledPlugin: vi.fn(),
  uninstallBundledPlugin: vi.fn(),
}))

vi.mock("@/lib/modules/package-manager/controls", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/modules/package-manager/controls")>()),
  isPackagedPluginInstall: () => true,
}))

vi.mock("@/lib/modules/package-manager/catalog-install", () => ({
  installCatalogModule: mocks.installCatalogModule,
}))

vi.mock("@/lib/modules/package-manager/installer", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/modules/package-manager/installer")>()),
  uninstallModule: mocks.uninstallModule,
}))

vi.mock("@/lib/modules/global-registry", () => ({
  loadGlobalModulesRegistry: mocks.loadGlobalModulesRegistry,
  installBundledPlugin: mocks.installBundledPlugin,
  uninstallBundledPlugin: mocks.uninstallBundledPlugin,
}))

function renderTab(initial: string[] = []) {
  const change = vi.fn()
  function Harness() {
    const [active, setActive] = useState(initial)
    return (
      <>
        <PluginsTab
          activeModules={active}
          selectedId="creative"
          onSelectedChange={() => undefined}
          onModuleEnabledChange={(id, enabled) => {
            change(id, enabled)
            setActive((current) =>
              enabled ? [...current, id] : current.filter((entry) => entry !== id),
            )
          }}
        />
        <ConfirmDialogHost />
      </>
    )
  }
  render(<Harness />)
  return change
}

beforeEach(async () => {
  localStorage.clear()
  await i18n.changeLanguage("en")
  mocks.installCatalogModule.mockReset()
  mocks.uninstallModule.mockReset()
  mocks.loadGlobalModulesRegistry.mockReset()
  mocks.installBundledPlugin.mockReset()
  mocks.uninstallBundledPlugin.mockReset()
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe("Plugins settings in packaged desktop builds", () => {
  it("downloads, verifies, and publishes via installCatalogModule instead of bundled install", async () => {
    mocks.loadGlobalModulesRegistry.mockResolvedValue({ installed: {}, uninstalled: [] })
    mocks.installCatalogModule.mockResolvedValue({
      result: { success: true, moduleId: "amby.creative", installedVersion: "0.1.10" },
      targetVersion: "0.1.10",
    })

    const change = renderTab()
    await screen.findByText("No plugins installed.")

    fireEvent.click(screen.getByRole("button", { name: "Plugin Store" }))
    const store = within(await screen.findByRole("dialog", { name: "Plugin Store" }))
    fireEvent.click(store.getByRole("button", { name: "Install" }))

    expect(await store.findByRole("button", { name: "Installed" })).toHaveProperty("disabled", true)
    expect(mocks.installCatalogModule).toHaveBeenCalledWith("amby.creative")
    expect(mocks.installBundledPlugin).not.toHaveBeenCalled()
    expect(change).toHaveBeenCalledWith("creative", true)
  })

  it("shows localized install failure text (no raw backend text) when download/verification fails", async () => {
    mocks.loadGlobalModulesRegistry.mockResolvedValue({ installed: {}, uninstalled: [] })
    mocks.installCatalogModule.mockResolvedValue({
      result: {
        success: false,
        moduleId: "amby.creative",
        error: "raw rust error /Users/alice/secret",
        errorCode: "INVALID_SIGNATURE",
      },
      targetVersion: "0.1.10",
    })

    const change = renderTab()
    await screen.findByText("No plugins installed.")

    fireEvent.click(screen.getByRole("button", { name: "Plugin Store" }))
    const store = within(await screen.findByRole("dialog", { name: "Plugin Store" }))
    fireEvent.click(store.getByRole("button", { name: "Install" }))

    expect(await store.findByText(installFailureText("INVALID_SIGNATURE"))).toBeTruthy()
    expect(store.queryByText(/raw rust error/i)).toBeNull()
    expect(change).not.toHaveBeenCalled()
  })

  it("uninstalls package files via uninstallModule in packaged mode", async () => {
    mocks.loadGlobalModulesRegistry.mockResolvedValue({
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
    mocks.uninstallModule.mockResolvedValue({ success: true })

    const change = renderTab(["creative"])
    const remove = await screen.findByRole("button", { name: "Remove" })
    fireEvent.click(remove)
    fireEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Remove" }),
    )

    await screen.findByText("No plugins installed.")
    expect(change).toHaveBeenCalledWith("creative", false)
    expect(mocks.uninstallModule).toHaveBeenCalledWith("amby.creative")
    expect(mocks.uninstallBundledPlugin).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
  })

  it("shows Needs download and one-click Download button for a legacy builtin Workshop entry", async () => {
    await i18n.changeLanguage("ru")
    mocks.loadGlobalModulesRegistry.mockResolvedValue({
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
    mocks.installCatalogModule.mockResolvedValue({
      result: { success: true, moduleId: "amby.creative", installedVersion: "0.1.10" },
      targetVersion: "0.1.10",
    })

    const change = renderTab()
    expect(await screen.findByText("Нужно скачать")).toBeTruthy()
    const downloadBtn = await screen.findByRole("button", { name: "Скачать" })
    fireEvent.click(downloadBtn)

    await waitFor(() => expect(mocks.installCatalogModule).toHaveBeenCalledWith("amby.creative"))
    expect(change).toHaveBeenCalledWith("creative", true)
    await waitFor(() => expect(screen.queryByText("Нужно скачать")).toBeNull())
  })

  it("shows Needs download when workspace enables Workshop without an installed package", async () => {
    await i18n.changeLanguage("ru")
    mocks.loadGlobalModulesRegistry.mockResolvedValue({ installed: {}, uninstalled: [] })
    await saveWorkspaceConfigPatch({ enabledModules: ["amby.tags", "amby.creative"] })
    mocks.installCatalogModule.mockResolvedValue({
      result: { success: true, moduleId: "amby.creative", installedVersion: "0.1.10" },
      targetVersion: "0.1.10",
    })

    const change = renderTab()
    expect(await screen.findByText("Нужно скачать")).toBeTruthy()
    fireEvent.click(await screen.findByRole("button", { name: "Скачать" }))

    await waitFor(() => expect(mocks.installCatalogModule).toHaveBeenCalledWith("amby.creative"))
    expect(change).toHaveBeenCalledWith("creative", true)
  })
})
