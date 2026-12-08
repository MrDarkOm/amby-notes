// @vitest-environment happy-dom
import { useState } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { ConfirmDialogHost } from "@/components/confirm-dialog-host"
import i18n from "@/lib/i18n"
import { installFailureText } from "@/lib/modules/package-manager/install-errors"
import { DEFAULT_PREFS } from "../app-config"
import { useSettingsStore } from "../use-settings-store"
import { PluginsTab } from "./settings-plugins"

const mocks = vi.hoisted(() => ({
  pickPluginPackageFile: vi.fn(),
  inspectCommunityPluginFile: vi.fn(),
  installCommunityPluginFile: vi.fn(),
  installCommunityPluginFromGithub: vi.fn(),
  resolveCommunityGithubPlugin: vi.fn(),
  loadGlobalModulesRegistry: vi.fn(),
  uninstallModule: vi.fn(),
  loadResolvedStorePlugins: vi.fn(),
}))

vi.mock("@/lib/modules/package-manager/community-install", () => ({
  pickPluginPackageFile: mocks.pickPluginPackageFile,
  inspectCommunityPluginFile: mocks.inspectCommunityPluginFile,
  installCommunityPluginFile: mocks.installCommunityPluginFile,
  installCommunityPluginFromGithub: mocks.installCommunityPluginFromGithub,
}))

vi.mock("@/lib/modules/package-manager/registry", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/modules/package-manager/registry")>()),
  loadResolvedStorePlugins: mocks.loadResolvedStorePlugins,
  resolveCommunityGithubPlugin: mocks.resolveCommunityGithubPlugin,
}))

vi.mock("@/lib/modules/global-registry", () => ({
  loadGlobalModulesRegistry: mocks.loadGlobalModulesRegistry,
  installBundledPlugin: vi.fn(),
  uninstallBundledPlugin: vi.fn(),
}))

vi.mock("@/lib/modules/package-manager/installer", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/modules/package-manager/installer")>()),
  uninstallModule: mocks.uninstallModule,
}))

function renderPlugins(initial: string[] = []) {
  const onToggle = vi.fn()
  function Harness() {
    const [active, setActive] = useState(initial)
    const [selectedId, setSelectedId] = useState("")
    return (
      <>
        <PluginsTab
          activeModules={active}
          selectedId={selectedId}
          onSelectedChange={setSelectedId}
          onModuleEnabledChange={(id, enabled) => {
            onToggle(id, enabled)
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
  return onToggle
}

beforeEach(async () => {
  localStorage.clear()
  await i18n.changeLanguage("en")
  useSettingsStore.setState({
    prefs: { ...DEFAULT_PREFS, thirdPartyPluginsEnabled: false },
    hydrated: true,
    setPrefs: async (patch) => {
      useSettingsStore.setState((state) => ({ prefs: { ...state.prefs, ...patch } }))
    },
  })
  mocks.pickPluginPackageFile.mockReset()
  mocks.inspectCommunityPluginFile.mockReset()
  mocks.installCommunityPluginFile.mockReset()
  mocks.installCommunityPluginFromGithub.mockReset()
  mocks.resolveCommunityGithubPlugin.mockReset()
  mocks.loadGlobalModulesRegistry.mockReset()
  mocks.uninstallModule.mockReset()
  mocks.loadResolvedStorePlugins.mockReset()
  mocks.loadResolvedStorePlugins.mockResolvedValue({ source: "snapshot", plugins: [] })
  mocks.loadGlobalModulesRegistry.mockResolvedValue({ installed: {}, uninstalled: [] })
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe("Community plugins UI flow in Settings → Plugins", () => {
  it("installs a ZIP plugin after warning confirmation, asks to turn on third-party switch, shows badge, and removes cleanly", async () => {
    mocks.pickPluginPackageFile.mockResolvedValue("/tmp/hello.zip")
    mocks.inspectCommunityPluginFile.mockResolvedValue({
      ok: true,
      preview: {
        id: "dev.hello",
        name: "Hello Plugin",
        version: "1.0.0",
        author: "Community Dev",
        description: "Says hello",
        authorUrl: null,
        trust: "community",
        source: "zip",
        hasStyles: true,
        alreadyInstalledVersion: null,
      },
    })
    mocks.installCommunityPluginFile.mockResolvedValue({
      ok: true,
      installed: {
        moduleId: "dev.hello",
        name: "Hello Plugin",
        version: "1.0.0",
        author: "Community Dev",
        description: "Says hello",
        authorUrl: null,
        trust: "community",
        source: "zip",
        previousVersion: null,
        installPath: "/modules/dev.hello/1.0.0",
        hasStyles: true,
      },
    })
    mocks.uninstallModule.mockResolvedValue({ success: true })

    const onToggle = renderPlugins()
    await screen.findByText("No plugins installed.")

    // Global switch defaults OFF
    const globalSwitch = screen.getByRole("switch", { name: "Third-party plugins" })
    expect(globalSwitch.getAttribute("aria-checked")).toBe("false")

    fireEvent.click(screen.getByRole("button", { name: "Add your own plugin" }))
    const dialog = within(await screen.findByRole("dialog", { name: "Add your own plugin" }))
    fireEvent.click(dialog.getByRole("button", { name: "Choose file…" }))

    expect(await dialog.findByText("Hello Plugin")).toBeTruthy()
    expect(dialog.getByText(/Community Dev · v1\.0\.0/)).toBeTruthy()

    // Cancelling warning confirmation does not install
    fireEvent.click(dialog.getByRole("button", { name: "Install" }))
    const warning1 = within(await screen.findByRole("alertdialog"))
    expect(warning1.getByText(/not checked by Amby/i)).toBeTruthy()
    fireEvent.click(warning1.getByRole("button", { name: "Cancel" }))
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    expect(mocks.installCommunityPluginFile).not.toHaveBeenCalled()

    // Confirming installs and then asks to turn on the global "Third-party plugins" switch
    fireEvent.click(dialog.getByRole("button", { name: "Install" }))
    const warning2 = within(await screen.findByRole("alertdialog"))
    fireEvent.click(warning2.getByRole("button", { name: "Install" }))

    const enablePrompt = within(await screen.findByRole("alertdialog"))
    expect(enablePrompt.getByText(/Turn on third-party plugins/i)).toBeTruthy()
    fireEvent.click(enablePrompt.getByRole("button", { name: "Turn on" }))

    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    expect(useSettingsStore.getState().prefs.thirdPartyPluginsEnabled).toBe(true)
    expect(onToggle).toHaveBeenCalledWith("dev.hello", true)
    expect(screen.getAllByText("Third-party").length).toBeGreaterThanOrEqual(1)

    // Remove uninstalls cleanly
    fireEvent.click(screen.getByRole("button", { name: "Remove" }))
    fireEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Remove" }),
    )
    await screen.findByText("No plugins installed.")
    expect(mocks.uninstallModule).toHaveBeenCalledWith("dev.hello")
  })

  it("validates GitHub links, reports NOT_FOR_AMBY cleanly, and supports GitHub updates", async () => {
    mocks.loadGlobalModulesRegistry.mockResolvedValue({
      installed: {
        "alice.notes": {
          id: "alice.notes",
          version: "1.0.0",
          activeVersion: "1.0.0",
          signatureStatus: "unsigned",
          source: "github:alice/notes-plugin",
          trust: "community",
          name: "Alice Notes",
          author: "Alice",
          description: "Notes helper",
          installedAt: 1,
        },
      },
      uninstalled: [],
    })
    // Background update check finds v1.2.0
    mocks.resolveCommunityGithubPlugin.mockResolvedValue({
      ok: true,
      repo: "alice/notes-plugin",
      manifest: {
        id: "alice.notes",
        name: "Alice Notes",
        version: "1.2.0",
        minAppVersion: "0.1.10",
        apiVersion: 1,
        author: "Alice",
        description: "Notes helper",
      },
      selectedVersion: { version: "1.2.0", minAppVersion: "0.1.10", source: "manifest" },
    })
    mocks.installCommunityPluginFromGithub.mockResolvedValue({
      ok: true,
      installed: {
        moduleId: "alice.notes",
        name: "Alice Notes",
        version: "1.2.0",
        author: "Alice",
        description: "Notes helper",
        authorUrl: null,
        trust: "community",
        source: "github:alice/notes-plugin",
        previousVersion: "1.0.0",
        installPath: "/modules/alice.notes/1.2.0",
        hasStyles: false,
      },
    })

    renderPlugins(["alice.notes"])

    // Global switch is off -> shows restricted-mode message & disables plugin switch
    expect(await screen.findByText("Third-party plugins are off")).toBeTruthy()
    expect(screen.getByRole("switch", { name: "Alice Notes" })).toHaveProperty("disabled", true)

    // Update button appears for GitHub-installed community plugin
    const updateBtn = await screen.findByRole("button", { name: "Update" })
    fireEvent.click(updateBtn)
    await waitFor(() =>
      expect(mocks.installCommunityPluginFromGithub).toHaveBeenCalledWith(
        "alice/notes-plugin",
        "1.2.0",
      ),
    )
    expect(await screen.findByText(/Alice · v1\.2\.0/)).toBeTruthy()

    // Test Obsidian plugin refusal (NOT_FOR_AMBY) in the GitHub tab of Add your own plugin
    mocks.resolveCommunityGithubPlugin.mockResolvedValueOnce({
      ok: false,
      errorCode: "NOT_FOR_AMBY",
      detail: "missing apiVersion",
    })
    fireEvent.click(screen.getByRole("button", { name: "Add your own plugin" }))
    const dialog = within(await screen.findByRole("dialog", { name: "Add your own plugin" }))
    fireEvent.mouseDown(dialog.getByRole("tab", { name: "GitHub link" }))
    fireEvent.click(dialog.getByRole("tab", { name: "GitHub link" }))
    const input = await dialog.findByPlaceholderText(/owner\/name/i)
    fireEvent.change(input, { target: { value: "https://github.com/bob/obsidian-calendar" } })
    fireEvent.click(dialog.getByRole("button", { name: "Install" }))

    expect(await dialog.findByText(installFailureText("NOT_FOR_AMBY"))).toBeTruthy()
  })
})
