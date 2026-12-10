// @vitest-environment happy-dom
import { useState } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { ConfirmDialogHost } from "@/components/confirm-dialog-host"
import i18n from "@/lib/i18n"
import { installFailureText } from "@/lib/modules/package-manager/install-errors"
import { PLUGIN_REGISTRY_README_URL } from "@/lib/modules/package-manager/registry"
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
  loadResolvedCommunityStorePlugins: vi.fn(),
  pickDevelopmentPlugin: vi.fn(),
  listDevelopmentPlugins: vi.fn(),
  connectDevelopmentPlugin: vi.fn(),
  disconnectDevelopmentPlugin: vi.fn(),
  reloadDevelopmentPlugin: vi.fn(),
  openWebAddress: vi.fn(),
}))

vi.mock("@/lib/storage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/storage")>()),
  pickDevelopmentPlugin: mocks.pickDevelopmentPlugin,
  listDevelopmentPlugins: mocks.listDevelopmentPlugins,
  connectDevelopmentPlugin: mocks.connectDevelopmentPlugin,
  disconnectDevelopmentPlugin: mocks.disconnectDevelopmentPlugin,
  reloadDevelopmentPlugin: mocks.reloadDevelopmentPlugin,
  developmentPluginsSupported: () => true,
  onDevelopmentPluginsChanged: async () => () => {},
  openWebAddress: mocks.openWebAddress,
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
  loadResolvedCommunityStorePlugins: mocks.loadResolvedCommunityStorePlugins,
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
  mocks.loadResolvedCommunityStorePlugins.mockReset()
  mocks.loadResolvedCommunityStorePlugins.mockResolvedValue({ source: "empty", plugins: [] })
  mocks.openWebAddress.mockReset()
  mocks.openWebAddress.mockResolvedValue(undefined)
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

    // Safe mode is off by default and the third-party consent is not given yet
    const safeMode = screen.getByRole("switch", { name: "Safe mode" })
    expect(safeMode.getAttribute("aria-checked")).toBe("false")
    expect(useSettingsStore.getState().prefs.thirdPartyPluginsEnabled).toBe(false)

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

    // Confirming installs and then asks to allow third-party plugins
    fireEvent.click(dialog.getByRole("button", { name: "Install" }))
    const warning2 = within(await screen.findByRole("alertdialog"))
    fireEvent.click(warning2.getByRole("button", { name: "Install" }))

    const enablePrompt = within(await screen.findByRole("alertdialog"))
    expect(enablePrompt.getByText(/Allow third-party plugins/i)).toBeTruthy()
    fireEvent.click(enablePrompt.getByRole("button", { name: "Allow" }))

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

    // No third-party consent yet -> the details explain it; the switch asks for consent when used
    expect(await screen.findByText("Third-party plugins are not allowed")).toBeTruthy()
    expect(screen.getByRole("switch", { name: "Alice Notes" })).toHaveProperty("disabled", false)

    // Update button appears for GitHub-installed community plugin
    const updateBtn = await screen.findByRole("button", { name: "Update" })
    fireEvent.click(updateBtn)
    await waitFor(() =>
      expect(mocks.installCommunityPluginFromGithub).toHaveBeenCalledWith(
        "alice/notes-plugin",
        "1.2.0",
        "alice.notes",
        false,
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

  it("does not list the retired built-in sync module as a third-party plugin", async () => {
    mocks.loadGlobalModulesRegistry.mockResolvedValue({
      installed: {
        "amby.sync": {
          id: "amby.sync",
          version: "1.0.0",
          activeVersion: "1.0.0",
          signatureStatus: "signed",
          source: "builtin",
          installedAt: 1,
        },
      },
      uninstalled: [],
    })
    renderPlugins(["amby.sync"])
    await screen.findByText("No plugins installed.")
    expect(screen.queryByText("Third-party")).toBeNull()
    expect(screen.queryByRole("switch", { name: "amby.sync" })).toBeNull()
  })

  it("shows empty state with submission README link when Browse has no community plugins", async () => {
    renderPlugins()
    await screen.findByText("No plugins installed.")

    fireEvent.click(screen.getByRole("button", { name: "Browse" }))
    const store = within(await screen.findByRole("region", { name: "Browse" }))
    expect(await store.findByText("No community plugins yet")).toBeTruthy()
    fireEvent.click(store.getByRole("button", { name: "How to submit a plugin" }))
    expect(mocks.openWebAddress).toHaveBeenCalledWith(PLUGIN_REGISTRY_README_URL)
  })

  it("renders Community Store cards with Third-party badge, requires confirmation before install, and supports updates", async () => {
    const communityEntry = {
      entry: {
        id: "alice.kanban",
        name: "Kanban Board",
        author: "Alice",
        description: "Simple kanban view",
        repo: "alice/amby-kanban",
      },
      compatibleVersion: {
        version: "1.1.0",
        minAppVersion: "0.1.10",
        apiVersion: 1,
        source: "manifest" as const,
      },
      downloadUrl:
        "https://github.com/alice/amby-kanban/releases/download/1.1.0/alice.kanban-1.1.0.amby-pkg",
      latestManifest: {
        id: "alice.kanban",
        name: "Kanban Board",
        version: "1.1.0",
        kind: "community",
        minAppVersion: "0.1.10",
        apiVersion: 1,
        author: "Alice",
        description: "Simple kanban view",
      },
      offline: false,
    }
    mocks.loadResolvedCommunityStorePlugins.mockResolvedValue({
      source: "remote",
      plugins: [communityEntry],
    })
    mocks.installCommunityPluginFromGithub.mockResolvedValue({
      ok: true,
      installed: {
        moduleId: "alice.kanban",
        name: "Kanban Board",
        version: "1.1.0",
        author: "Alice",
        description: "Simple kanban view",
        authorUrl: null,
        trust: "community",
        source: "github:alice/amby-kanban",
        previousVersion: null,
        installPath: "/modules/alice.kanban/1.1.0",
        hasStyles: false,
      },
    })
    mocks.resolveCommunityGithubPlugin.mockResolvedValue({
      ok: true,
      repo: "alice/amby-kanban",
      manifest: communityEntry.latestManifest,
      selectedVersion: communityEntry.compatibleVersion,
    })

    const onToggle = renderPlugins()
    await screen.findByText("No plugins installed.")

    fireEvent.click(screen.getByRole("button", { name: "Browse" }))
    const store = within(await screen.findByRole("region", { name: "Browse" }))
    expect(await store.findByText("Kanban Board")).toBeTruthy()
    fireEvent.click(store.getByRole("switch", { name: "Official only" }))
    expect(store.queryByText("Kanban Board")).toBeNull()
    fireEvent.click(store.getByRole("switch", { name: "Official only" }))
    fireEvent.change(store.getByRole("searchbox", { name: "Search plugins" }), {
      target: { value: "kanban" },
    })
    expect(store.getByText("Plugins shown: 1")).toBeTruthy()
    // The only match is selected and its details show trust, author and version
    expect(store.getByText("Third-party")).toBeTruthy()
    expect(store.getByText("v1.1.0")).toBeTruthy()
    expect(store.getAllByText("Alice").length).toBeGreaterThan(0)

    // Repo link opens GitHub repo URL
    fireEvent.click(store.getByRole("button", { name: "alice/amby-kanban" }))
    expect(mocks.openWebAddress).toHaveBeenCalledWith("https://github.com/alice/amby-kanban")

    // Cancelling confirmation does not install
    fireEvent.click(store.getByRole("button", { name: "Install" }))
    const warning1 = within(await screen.findByRole("alertdialog"))
    expect(warning1.getByText(/not checked by Amby/i)).toBeTruthy()
    fireEvent.click(warning1.getByRole("button", { name: "Cancel" }))
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    expect(mocks.installCommunityPluginFromGithub).not.toHaveBeenCalled()

    // Confirming installs via installCommunityPluginFromGithub and prompts for global third-party switch
    fireEvent.click(store.getByRole("button", { name: "Install" }))
    const warning2 = within(await screen.findByRole("alertdialog"))
    fireEvent.click(warning2.getByRole("button", { name: "Install" }))

    const enablePrompt = within(await screen.findByRole("alertdialog"))
    expect(enablePrompt.getByText(/Allow third-party plugins/i)).toBeTruthy()
    fireEvent.click(enablePrompt.getByRole("button", { name: "Allow" }))

    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
    expect(mocks.installCommunityPluginFromGithub).toHaveBeenCalledWith(
      "alice/amby-kanban",
      "1.1.0",
    )
    expect(useSettingsStore.getState().prefs.thirdPartyPluginsEnabled).toBe(true)
    expect(onToggle).toHaveBeenCalledWith("alice.kanban", true)
    expect(await store.findByRole("button", { name: "Installed" })).toHaveProperty("disabled", true)
  })

  it("shows Update on a Community Store card when a newer version is available and updates cleanly", async () => {
    mocks.loadGlobalModulesRegistry.mockResolvedValue({
      installed: {
        "alice.kanban": {
          id: "alice.kanban",
          version: "1.0.0",
          activeVersion: "1.0.0",
          signatureStatus: "unsigned",
          source: "github:alice/amby-kanban",
          trust: "community",
          name: "Kanban Board",
          author: "Alice",
          description: "Simple kanban view",
          installedAt: 1,
        },
      },
      uninstalled: [],
    })
    mocks.resolveCommunityGithubPlugin.mockResolvedValue({
      ok: false,
      errorCode: "RELEASE_NOT_FOUND",
      detail: "skip background check",
    })
    mocks.loadResolvedCommunityStorePlugins.mockResolvedValue({
      source: "remote",
      plugins: [
        {
          entry: {
            id: "alice.kanban",
            name: "Kanban Board",
            author: "Alice",
            description: "Simple kanban view",
            repo: "alice/amby-kanban",
          },
          compatibleVersion: {
            version: "1.2.0",
            minAppVersion: "0.1.10",
            apiVersion: 1,
            source: "manifest",
          },
          downloadUrl: null,
          latestManifest: {
            id: "alice.kanban",
            name: "Kanban Board",
            version: "1.2.0",
            kind: "community",
            minAppVersion: "0.1.10",
            apiVersion: 1,
            author: "Alice",
            description: "Simple kanban view",
          },
          offline: false,
        },
      ],
    })
    mocks.installCommunityPluginFromGithub.mockResolvedValue({
      ok: true,
      installed: {
        moduleId: "alice.kanban",
        name: "Kanban Board",
        version: "1.2.0",
        author: "Alice",
        description: "Simple kanban view",
        authorUrl: null,
        trust: "community",
        source: "github:alice/amby-kanban",
        previousVersion: "1.0.0",
        installPath: "/modules/alice.kanban/1.2.0",
        hasStyles: false,
      },
    })

    renderPlugins(["alice.kanban"])
    await screen.findByText("Third-party plugins are not allowed")

    fireEvent.click(screen.getByRole("button", { name: "Browse" }))
    const store = within(await screen.findByRole("region", { name: "Browse" }))
    fireEvent.click(await store.findByRole("button", { name: /Kanban/ }))
    expect(store.getByRole("button", { name: "Enable" })).toBeTruthy()
    expect(store.getByRole("button", { name: "Remove" })).toBeTruthy()
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true })
    fireEvent.click(store.getByRole("button", { name: "Share link" }))
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith("https://github.com/alice/amby-kanban"),
    )
    expect(await store.findByRole("button", { name: "Link copied" })).toBeTruthy()
    const updateBtn = await store.findByRole("button", { name: "Update" })
    fireEvent.click(updateBtn)

    await waitFor(() =>
      expect(mocks.installCommunityPluginFromGithub).toHaveBeenCalledWith(
        "alice/amby-kanban",
        "1.2.0",
        "alice.kanban",
        false,
      ),
    )
    expect(await store.findByRole("button", { name: "Installed" })).toHaveProperty("disabled", true)
  })
})

it("connects a development folder only after confirmation and offers reload and disconnect", async () => {
  const entry = {
    id: "dev.folder",
    path: "/tmp/example/dist",
    author: "Example",
    name: "Folder Plugin",
  }
  mocks.loadGlobalModulesRegistry.mockResolvedValue({
    installed: {
      [entry.id]: {
        id: entry.id,
        name: "Installed Folder Plugin",
        activeVersion: "1.0.0",
        source: "zip",
        trust: "community",
      },
    },
    uninstalled: [],
  })
  mocks.pickDevelopmentPlugin.mockResolvedValue({ plugin: entry, token: "picked" })
  mocks.listDevelopmentPlugins.mockResolvedValue({ enabled: true, plugins: [] })
  mocks.connectDevelopmentPlugin.mockResolvedValue(undefined)
  mocks.disconnectDevelopmentPlugin.mockResolvedValue(undefined)
  mocks.reloadDevelopmentPlugin.mockResolvedValue(undefined)
  renderPlugins()

  expect(screen.queryByRole("button", { name: "Load plugin folder…" })).toBeNull()
  fireEvent.click(screen.getByRole("switch", { name: "Developer mode" }))
  fireEvent.click(await screen.findByRole("button", { name: "Load plugin folder…" }))
  const warning = within(await screen.findByRole("alertdialog"))
  expect(warning.getByText(/not checked by Amby/i)).toBeTruthy()
  expect(mocks.connectDevelopmentPlugin).not.toHaveBeenCalled()
  mocks.listDevelopmentPlugins.mockResolvedValue({ enabled: true, plugins: [entry] })
  fireEvent.click(warning.getByRole("button", { name: "Install" }))
  expect(await screen.findByText("Development")).toBeTruthy()
  expect(screen.getByText(entry.path)).toBeTruthy()
  expect(mocks.connectDevelopmentPlugin).toHaveBeenCalledWith("picked")
  expect(screen.getByText(/takes precedence over the installed plugin/)).toBeTruthy()
  expect(screen.queryByText("Third-party")).toBeNull()
  expect(screen.getByRole("button", { name: "Reload" }).hasAttribute("disabled")).toBe(true)

  fireEvent.click(screen.getByRole("button", { name: "Allow third-party plugins" }))
  fireEvent.click(
    within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Allow" }),
  )
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Reload" }).hasAttribute("disabled")).toBe(false),
  )
  fireEvent.click(screen.getByRole("button", { name: "Reload" }))
  await waitFor(() => expect(mocks.reloadDevelopmentPlugin).toHaveBeenCalledWith(entry.id))
  mocks.listDevelopmentPlugins.mockResolvedValue({ enabled: true, plugins: [] })
  fireEvent.click(screen.getByRole("button", { name: "Disconnect" }))
  await waitFor(() => expect(screen.queryByText("Development")).toBeNull())
  expect(mocks.disconnectDevelopmentPlugin).toHaveBeenCalledWith(entry.id)
  expect(screen.getAllByText("Installed Folder Plugin").length).toBeGreaterThan(0)
})
