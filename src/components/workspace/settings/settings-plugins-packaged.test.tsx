// @vitest-environment happy-dom
import { useState } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { ConfirmDialogHost } from "@/components/confirm-dialog-host"
import i18n from "@/lib/i18n"
import { useAppNoticesStore } from "@/components/workspace/notices/use-app-notices-store"
import { installFailureText } from "@/lib/modules/package-manager/install-errors"
import { saveWorkspaceConfigPatch } from "../app-config"
import { PluginsTab } from "./settings-plugins"

const mocks = vi.hoisted(() => ({
  installCatalogModule: vi.fn(),
  uninstallModule: vi.fn(),
  loadGlobalModulesRegistry: vi.fn(),
  installBundledPlugin: vi.fn(),
  uninstallBundledPlugin: vi.fn(),
  loadResolvedStorePlugins: vi.fn(),
}))

vi.mock("@/lib/modules/package-manager/controls", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/modules/package-manager/controls")>()),
  isPackagedPluginInstall: () => true,
}))

vi.mock("@/lib/modules/package-manager/catalog-install", () => ({
  installCatalogModule: mocks.installCatalogModule,
}))

vi.mock("@/lib/modules/package-manager/registry", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/modules/package-manager/registry")>()),
  loadResolvedStorePlugins: mocks.loadResolvedStorePlugins,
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
  useAppNoticesStore.setState({ notices: [] })
  await i18n.changeLanguage("en")
  mocks.installCatalogModule.mockReset()
  mocks.uninstallModule.mockReset()
  mocks.loadGlobalModulesRegistry.mockReset()
  mocks.installBundledPlugin.mockReset()
  mocks.uninstallBundledPlugin.mockReset()
  mocks.loadResolvedStorePlugins.mockReset()
  mocks.loadResolvedStorePlugins.mockResolvedValue({
    source: "snapshot",
    plugins: [
      {
        entry: {
          id: "amby.creative",
          name: "Creative Studio",
          author: "Amby",
          description: "Workshop",
          repo: "MrDarkOm/AmbyNotes-CreativeWorkshop",
        },
        compatibleVersion: null,
        downloadUrl: null,
        latestManifest: null,
        offline: true,
      },
    ],
  })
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

    fireEvent.click(screen.getByRole("button", { name: "Browse" }))
    const store = within(await screen.findByRole("region", { name: "Browse" }))
    fireEvent.click(await store.findByRole("button", { name: "Install" }))

    expect(await store.findByRole("button", { name: "Installed" })).toHaveProperty("disabled", true)
    expect(mocks.installCatalogModule).toHaveBeenCalledWith("amby.creative")
    expect(mocks.installBundledPlugin).not.toHaveBeenCalled()
    expect(change).toHaveBeenCalledWith("creative", true)
  })

  it("uses plugin wording when the Workshop package is incompatible", async () => {
    mocks.loadGlobalModulesRegistry.mockResolvedValue({ installed: {}, uninstalled: [] })
    mocks.installCatalogModule.mockResolvedValue({
      result: {
        success: false,
        moduleId: "amby.creative",
        error: "raw rust error /Users/alice/secret",
        errorCode: "INCOMPATIBLE_VERSION",
      },
      targetVersion: "0.1.10",
    })

    const change = renderTab()
    await screen.findByText("No plugins installed.")

    fireEvent.click(screen.getByRole("button", { name: "Browse" }))
    const store = within(await screen.findByRole("region", { name: "Browse" }))
    fireEvent.click(await store.findByRole("button", { name: "Install" }))

    expect(
      await store.findByText(
        "The plugin is incompatible with this version of Amby, so it was not installed. Update Amby or choose another version of the plugin.",
      ),
    ).toBeTruthy()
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

  it("shows Update in the Browse when a newer compatible version exists and updates atomically", async () => {
    mocks.loadGlobalModulesRegistry.mockResolvedValue({
      installed: {
        "amby.creative": {
          id: "amby.creative",
          version: "0.1.9",
          activeVersion: "0.1.9",
          signatureStatus: "signed",
          source: "catalog",
          installedAt: 1,
        },
      },
      uninstalled: [],
    })
    const resolvedUpdate = {
      entry: {
        id: "amby.creative",
        name: "Creative Studio",
        author: "Amby",
        description: "Workshop",
        repo: "MrDarkOm/AmbyNotes-CreativeWorkshop",
      },
      compatibleVersion: {
        version: "0.1.10",
        minAppVersion: "0.1.10",
        maxAppVersion: "0.1.10",
        apiVersion: 1,
        source: "manifest" as const,
      },
      downloadUrl:
        "https://github.com/MrDarkOm/AmbyNotes-CreativeWorkshop/releases/download/0.1.10/amby.creative-0.1.10.amby-pkg",
      latestManifest: null,
      offline: false,
    }
    mocks.loadResolvedStorePlugins.mockResolvedValue({
      source: "remote",
      plugins: [resolvedUpdate],
    })
    mocks.installCatalogModule.mockResolvedValue({
      result: {
        success: true,
        moduleId: "amby.creative",
        installedVersion: "0.1.10",
        previousVersion: "0.1.9",
      },
      targetVersion: "0.1.10",
    })

    const change = renderTab(["creative"])
    await screen.findByRole("switch", { name: "Creative Studio" })

    expect(await screen.findByRole("button", { name: "Update" })).toBeTruthy()
    expect(screen.getByText("Update available: v0.1.10")).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Check for updates" }))
    expect(await screen.findByText("1 update available")).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Browse" }))
    const store = within(await screen.findByRole("region", { name: "Browse" }))
    expect(store.getByText("v0.1.10 (installed: v0.1.9)")).toBeTruthy()

    const updateBtn = await store.findByRole("button", { name: "Update" })
    expect(updateBtn).toHaveProperty("disabled", false)
    fireEvent.click(updateBtn)

    expect(await store.findByRole("button", { name: "Installed" })).toHaveProperty("disabled", true)
    expect(mocks.installCatalogModule).toHaveBeenCalledWith("amby.creative", {
      resolved: resolvedUpdate,
    })
    // Updating an already-installed plugin does not toggle its workspace enabled state.
    expect(change).not.toHaveBeenCalled()
  })

  it("shows localized error and keeps Update available when an update fails", async () => {
    mocks.loadGlobalModulesRegistry.mockResolvedValue({
      installed: {
        "amby.creative": {
          id: "amby.creative",
          version: "0.1.9",
          activeVersion: "0.1.9",
          signatureStatus: "signed",
          source: "catalog",
          installedAt: 1,
        },
      },
      uninstalled: [],
    })
    mocks.loadResolvedStorePlugins.mockResolvedValue({
      source: "remote",
      plugins: [
        {
          entry: {
            id: "amby.creative",
            name: "Creative Studio",
            author: "Amby",
            description: "Workshop",
            repo: "MrDarkOm/AmbyNotes-CreativeWorkshop",
          },
          compatibleVersion: {
            version: "0.1.10",
            minAppVersion: "0.1.10",
            apiVersion: 1,
            source: "manifest",
          },
          downloadUrl:
            "https://github.com/MrDarkOm/AmbyNotes-CreativeWorkshop/releases/download/0.1.10/amby.creative-0.1.10.amby-pkg",
          latestManifest: null,
          offline: false,
        },
      ],
    })
    mocks.installCatalogModule.mockResolvedValue({
      result: {
        success: false,
        moduleId: "amby.creative",
        error: "raw backend failure",
        errorCode: "PUBLISH_FAILED",
      },
      targetVersion: "0.1.10",
    })

    renderTab(["creative"])
    await screen.findByRole("switch", { name: "Creative Studio" })

    fireEvent.click(screen.getByRole("button", { name: "Browse" }))
    const store = within(await screen.findByRole("region", { name: "Browse" }))
    fireEvent.click(await store.findByRole("button", { name: "Update" }))

    expect(await store.findByText(installFailureText("PUBLISH_FAILED"))).toBeTruthy()
    expect(store.queryByText(/raw backend failure/i)).toBeNull()
    expect(store.getByRole("button", { name: "Update" })).toHaveProperty("disabled", false)
  })

  it("handles offline registry fallback calmly with no alarming notices and keeps installed plugins working", async () => {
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
    // Default mock returns offline snapshot; verify no alarming notice is posted.
    renderTab(["creative"])
    await screen.findByRole("switch", { name: "Creative Studio" })

    fireEvent.click(screen.getByRole("button", { name: "Browse" }))
    const store = within(await screen.findByRole("region", { name: "Browse" }))
    expect(await store.findByRole("button", { name: "Installed" })).toHaveProperty("disabled", true)
    expect(useAppNoticesStore.getState().notices).toEqual([])
  })
})
