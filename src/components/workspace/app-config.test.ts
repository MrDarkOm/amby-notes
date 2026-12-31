import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  loadSettings,
  resolveAiConfig,
  saveSettingsPatch,
  loadWorkspaceConfig,
  saveWorkspaceConfigPatch,
  updateModuleSettings,
  loadSession,
  saveSession,
  loadWorkspaces,
  saveWorkspaces,
  AI_CONNECTIONS_FILE,
  SETTINGS_FILE,
  WORKSPACE_FILE,
  SESSION_FILE,
  SETTINGS_SCHEMA_VERSION,
  WORKSPACE_SCHEMA_VERSION,
  SESSION_SCHEMA_VERSION,
  WORKSPACES_SCHEMA_VERSION,
  SETTINGS_SAVE_ERROR_EVENT,
  normalizeAppPreferences,
  systemLanguage,
  DEFAULT_PREFS,
} from "./app-config"
import {
  BUILTIN_MODULE_IDS,
  MODULES_REGISTRY_FILE,
  STANDARD_MODULES,
  toShortModuleId,
  WRITER_MODULES,
} from "@/lib/modules"
import * as devPluginSources from "@/lib/modules/host/dev-plugin-sources"
import * as pluginControls from "@/lib/modules/package-manager/controls"
import { readGlobalSettingsResult, settingsRepository } from "@/lib/storage"
import { projectAiConnections } from "./ai/connections"
import { SUPPORTED_LANGUAGES } from "@/lib/i18n"
import { useAppNoticesStore } from "./notices/use-app-notices-store"
import { useNoticeToastStore } from "./notices/use-notice-toasts-store"

describe("app-config & settings storage resilience (WP-19)", () => {
  const store = new Map<string, string>()

  beforeEach(() => {
    store.clear()
    const target = new EventTarget()
    vi.stubGlobal("window", target)
    vi.stubGlobal(
      "CustomEvent",
      class CustomEvent<T> extends Event {
        detail: T
        constructor(type: string, init?: CustomEventInit<T>) {
          super(type, init)
          this.detail = init?.detail as T
        }
      },
    )
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, value),
      removeItem: (key: string) => store.delete(key),
      key: (index: number) => [...store.keys()][index] ?? null,
      get length() {
        return store.size
      },
      clear: () => store.clear(),
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it("changes the settings of one plugin and keeps those of the others", async () => {
    await saveWorkspaceConfigPatch({ moduleSettings: { "me.other": { keep: true } } })
    const add = (key: string) =>
      updateModuleSettings("me.voice", (saved) => ({ ...(saved as object), [key]: 1 }))
    await Promise.all([add("a"), add("b")])
    expect((await loadWorkspaceConfig()).moduleSettings).toEqual({
      "me.other": { keep: true },
      "me.voice": { a: 1, b: 1 },
    })
  })

  it("persists Settings geometry across unrelated preference saves", async () => {
    const geometry = { x: 105, y: 52, width: 900, height: 600, maximized: true }
    await saveSettingsPatch({ settingsWindowGeometry: geometry })
    await saveSettingsPatch({ prefs: { ...DEFAULT_PREFS, language: "en" } })
    const saved = await loadSettings()
    expect(saved.settingsWindowGeometry).toEqual(geometry)
    expect(saved.prefs.language).toBe("en")
  })

  it("round-trips collapsed tree IDs without requiring an existing session migration", async () => {
    const session = await loadSession("/test/vault")
    expect(session.closedTreeIds ?? []).toEqual([])
    await saveSession({ ...session, closedTreeIds: ["folder:/test/vault/Projects", "note-id"] })
    expect((await loadSession("/test/vault")).closedTreeIds).toEqual([
      "folder:/test/vault/Projects",
      "note-id",
    ])
  })

  it("handles missing file by returning typed result and defaults with schemaVersion", async () => {
    const res = await readGlobalSettingsResult<unknown>("module-catalog.json")
    expect(res.status).toBe("missing")

    const settings = await loadSettings()
    expect(settings.schemaVersion).toBe(SETTINGS_SCHEMA_VERSION)
    expect(settings.panelScope).toBe("global")
    expect(settings.prefs.theme).toBe("dark")
    expect(settings.prefs.updates.autoUpdate).toBe(true)
    expect(settings.prefs.updates.channel).toBe("stable")
    expect(settings.experimental.databasesV1).toBe(false)

    const workspaces = await loadWorkspaces()
    expect(workspaces.schemaVersion).toBe(WORKSPACES_SCHEMA_VERSION)
    expect(workspaces.recent).toEqual([])

    const wsConfig = await loadWorkspaceConfig()
    expect(wsConfig.schemaVersion).toBe(WORKSPACE_SCHEMA_VERSION)
    expect(wsConfig.confirmations.confirmFileDelete).toBe(true)

    const session = await loadSession("/test/vault")
    expect(session.schemaVersion).toBe(SESSION_SCHEMA_VERSION)
    expect(session.tabs).toEqual([])
  })

  it.each([
    "light",
    "dark",
    "system",
    "catppuccin-light",
    "catppuccin",
    "catppuccin:system",
    "gruvbox-light",
    "gruvbox",
    "gruvbox:system",
  ])("keeps the saved theme ID %s in global and vault settings", async (theme) => {
    await saveSettingsPatch({ prefs: { ...DEFAULT_PREFS, theme } })
    await saveWorkspaceConfigPatch({ theme })

    expect((await loadSettings()).prefs.theme).toBe(theme)
    expect((await loadWorkspaceConfig()).theme).toBe(theme)
  })

  it("reads the font size in percent, from the earlier three sizes when it is missing", async () => {
    store.set("amby:g:" + SETTINGS_FILE, JSON.stringify({ prefs: { fontScale: "lg" } }))
    expect((await loadSettings()).prefs).toMatchObject({ fontScale: "lg", fontSize: 113 })
    store.set("amby:g:" + SETTINGS_FILE, JSON.stringify({ prefs: { fontScale: "sm" } }))
    expect((await loadSettings()).prefs.fontSize).toBe(88)
    store.set("amby:g:" + SETTINGS_FILE, JSON.stringify({ prefs: { fontSize: 250 } }))
    expect((await loadSettings()).prefs.fontSize).toBe(130)
    store.set("amby:g:" + SETTINGS_FILE, JSON.stringify({ prefs: { fontSize: 117.4 } }))
    expect((await loadSettings()).prefs.fontSize).toBe(117)
  })

  it("reads settings with a UTF-8 BOM without treating them as corrupt", async () => {
    const raw =
      "\uFEFF" + JSON.stringify({ defaultTheme: "dark", themeLibrary: { version: 2, themes: [] } })
    store.set("amby:g:" + SETTINGS_FILE, raw)
    await expect(loadSettings()).resolves.toMatchObject({ defaultTheme: "dark" })
    expect(store.get("amby:g:" + SETTINGS_FILE)).toBe(raw)
  })

  it("round-trips versioned AI connections and unrelated unknown settings", async () => {
    const ai = {
      version: 1,
      activeModelId: "old",
      extra: "keep",
      connections: [
        {
          id: "c",
          provider: "openai",
          method: "api",
          label: "Account",
          baseUrl: "",
          credentialId: "key",
          apiVersion: "",
        },
      ],
      models: [
        {
          id: "old",
          connectionId: "c",
          model: "gpt",
          label: "GPT",
          enabled: true,
          available: true,
          origin: "legacy",
        },
      ],
    }
    store.set("amby:g:" + AI_CONNECTIONS_FILE, JSON.stringify(ai))
    store.set(
      "amby:g:" + SETTINGS_FILE,
      JSON.stringify({ ai: stockLegacy, foreign: { keep: true } }),
    )
    const settings = await loadSettings()
    expect(settings.ai.models[0]).toMatchObject({ id: "old", credentialId: "key" })
    await saveSettingsPatch({ defaultTheme: "dark" })
    const saved = JSON.parse(store.get("amby:g:" + SETTINGS_FILE)!)
    expect(saved.ai).toEqual(stockLegacy)
    expect(saved.foreign).toEqual({ keep: true })
    await expect(saveSettingsPatch({ ai: { ...settings.ai, models: [] } })).rejects.toThrow(
      "invalidAiMutation",
    )
    const changed = {
      ...settings.ai.connectionSettings!,
      models: settings.ai.connectionSettings!.models.map((model) => ({ ...model, enabled: false })),
    }
    await saveSettingsPatch(
      { ai: projectAiConnections(changed) },
      { expectedAi: settings.ai.connectionSettings },
    )
    await expect(saveSettingsPatch({ ai: settings.ai })).rejects.toThrow("settingsChanged")
    // The change lives in the connections file; the section in settings.json is as it was.
    expect(JSON.parse(store.get("amby:g:" + AI_CONNECTIONS_FILE)!).models[0].enabled).toBe(false)
    expect(JSON.parse(store.get("amby:g:" + SETTINGS_FILE)!).ai).toEqual(stockLegacy)
  })

  it.each([
    ["on a first launch", null],
    ["when settings.json exists without connections", JSON.stringify({ prefs: {} })],
  ])("saves the first AI connection %s", async (_case, stored) => {
    if (stored) store.set("amby:g:" + SETTINGS_FILE, stored)
    const { ai } = await loadSettings()
    expect(ai.connectionSettings).toMatchObject({ connections: [], models: [] })
    const next = {
      ...ai.connectionSettings!,
      connections: [
        {
          id: "c",
          provider: "anthropic",
          method: "claude-cli" as const,
          label: "Claude",
          baseUrl: "",
          credentialId: null,
          apiVersion: "",
        },
      ],
    }
    await saveSettingsPatch(
      { ai: projectAiConnections(next) },
      { expectedAi: ai.connectionSettings },
    )
    const saved = (await loadSettings()).ai.connectionSettings
    expect(saved?.connections).toEqual(next.connections)
  })

  it("keeps unknown settings keys, including nested ones, when another setting is saved", async () => {
    store.set(
      "amby:g:" + SETTINGS_FILE,
      JSON.stringify({
        foreign: { keep: true },
        prefs: {
          theme: "dark",
          futureTopLevel: { a: 1 },
          editor: { autosaveMs: 800, futureEditorKey: "keep" },
          shortcuts: { futureShortcut: "Mod+K" },
        },
      }),
    )
    await saveSettingsPatch({ defaultTheme: "dark" })
    await saveSettingsPatch({ prefs: { ...(await loadSettings()).prefs, density: "compact" } })
    const saved = JSON.parse(store.get("amby:g:" + SETTINGS_FILE)!)
    expect(saved.foreign).toEqual({ keep: true })
    expect(saved.prefs.futureTopLevel).toEqual({ a: 1 })
    expect(saved.prefs.editor.futureEditorKey).toBe("keep")
    expect(saved.prefs.editor.autosaveMs).toBe(800)
    expect(saved.prefs.shortcuts.futureShortcut).toBe("Mod+K")
    expect(saved.prefs.density).toBe("compact")
  })

  it("preserves the manual Dev channel opt-in through repeated settings saves", async () => {
    const key = "amby:g:" + SETTINGS_FILE
    store.set(key, JSON.stringify({ devChannel: true }))
    expect((await loadSettings()).devChannel).toBe(true)

    await saveSettingsPatch({ defaultTheme: "dark" })
    await saveSettingsPatch({ prefs: { ...(await loadSettings()).prefs, density: "compact" } })
    await saveSettingsPatch({ experimental: { databasesV1: false } })
    expect(JSON.parse(store.get(key)!).devChannel).toBe(true)
  })

  it.each([undefined, false, "true", 1, { enabled: true }])(
    "only recognizes a top-level boolean true Dev channel opt-in (%j)",
    async (devChannel) => {
      const key = "amby:g:" + SETTINGS_FILE
      store.set(key, JSON.stringify({ devChannel, prefs: { devChannel: true } }))
      expect((await loadSettings()).devChannel).not.toBe(true)
      await saveSettingsPatch({ defaultTheme: "dark" })
      expect(JSON.parse(store.get(key)!).devChannel).toEqual(devChannel)
    },
  )

  const connectionsOf = (id: string, enabled = true) => ({
    version: 1,
    activeModelId: id,
    connections: [
      {
        id: `c-${id}`,
        provider: "openai",
        method: "api",
        label: id,
        baseUrl: "",
        credentialId: null,
        apiVersion: "",
      },
    ],
    models: [
      {
        id,
        connectionId: `c-${id}`,
        model: "gpt",
        label: id,
        enabled,
        available: true,
        origin: "catalog",
      },
    ],
  })
  const stockLegacy = {
    models: [
      {
        id: "default-ollama",
        label: "Ollama",
        provider: "ollama",
        model: "llama3.2",
        baseUrl: "",
        credentialId: null,
        apiVersion: "",
      },
    ],
    activeModelId: "default-ollama",
  }

  it("reads the connections from their own file, ahead of whatever settings.json holds", async () => {
    store.set("amby:g:" + SETTINGS_FILE, JSON.stringify({ ai: stockLegacy }))
    store.set("amby:g:" + AI_CONNECTIONS_FILE, JSON.stringify(connectionsOf("mine")))
    const settings = await loadSettings()
    expect(settings.ai.models.map((model) => model.id)).toEqual(["mine"])
  })

  it("reads the file even when settings.json does not exist", async () => {
    store.set("amby:g:" + AI_CONNECTIONS_FILE, JSON.stringify(connectionsOf("alone")))
    expect((await loadSettings()).ai.models[0]?.id).toBe("alone")
  })

  it("saves connections to their file and leaves the settings.json section as an older build keeps it", async () => {
    const legacy = JSON.stringify({
      unknown: 1,
      ai: stockLegacy,
      themeLibrary: { version: 2, themes: [] },
    })
    store.set("amby:g:" + SETTINGS_FILE, legacy)
    store.set("amby:g:" + AI_CONNECTIONS_FILE, JSON.stringify(connectionsOf("mine")))
    const settings = await loadSettings()
    const changed = {
      ...settings.ai.connectionSettings!,
      models: settings.ai.connectionSettings!.models.map((model) => ({ ...model, enabled: false })),
    }
    await saveSettingsPatch(
      { ai: projectAiConnections(changed) },
      { expectedAi: settings.ai.connectionSettings },
    )
    expect(JSON.parse(store.get("amby:g:" + AI_CONNECTIONS_FILE)!).models[0].enabled).toBe(false)
    expect(store.get("amby:g:" + SETTINGS_FILE)).toBe(legacy)
  })

  it("keeps the section of settings.json as it is when only other settings are saved", async () => {
    store.set("amby:g:" + SETTINGS_FILE, JSON.stringify({ ai: stockLegacy }))
    store.set("amby:g:" + AI_CONNECTIONS_FILE, JSON.stringify(connectionsOf("mine")))
    await saveSettingsPatch({ defaultTheme: "dark" })
    const saved = JSON.parse(store.get("amby:g:" + SETTINGS_FILE)!)
    expect(saved.defaultTheme).toBe("dark")
    expect(saved.ai).toEqual(stockLegacy)
    expect(JSON.parse(store.get("amby:g:" + AI_CONNECTIONS_FILE)!).models[0].id).toBe("mine")
  })

  it("never writes the connections into settings.json", async () => {
    store.set("amby:g:" + AI_CONNECTIONS_FILE, JSON.stringify(connectionsOf("mine")))
    await saveSettingsPatch({ defaultTheme: "dark" })
    expect(JSON.parse(store.get("amby:g:" + SETTINGS_FILE)!).ai?.version).toBeUndefined()
  })

  it("refuses a connections file of a future version and a damaged one", async () => {
    store.set("amby:g:" + AI_CONNECTIONS_FILE, JSON.stringify({ version: 99, models: [] }))
    await expect(loadSettings()).rejects.toThrow("unsupportedAiVersion")
    store.set("amby:g:" + AI_CONNECTIONS_FILE, "{")
    await expect(loadSettings()).rejects.toThrow("corruptAiConnections")
  })

  it("handles corrupt JSON by creating a recoverable copy before restoring defaults", async () => {
    // Write corrupt json to global settings and vault session
    store.set("amby:g:" + SETTINGS_FILE, "{ corrupt: invalid json")
    store.set("amby:vmeta:" + SESSION_FILE, "not valid json {[[")

    const corruptRes = await readGlobalSettingsResult(SETTINGS_FILE)
    expect(corruptRes.status).toBe("corrupt")

    const settings = await loadSettings()
    expect(settings.schemaVersion).toBe(SETTINGS_SCHEMA_VERSION)
    expect(settings.prefs.theme).toBe("dark")

    // Check that corrupt backup was saved in storage
    const corruptKeys = [...store.keys()].filter((k) => k.includes("settings.json.corrupt-"))
    expect(corruptKeys.length).toBeGreaterThanOrEqual(1)
    expect(store.get(corruptKeys[0])).toBe("{ corrupt: invalid json")

    // Session corrupt handling
    const session = await loadSession("/test/vault")
    expect(session.schemaVersion).toBe(SESSION_SCHEMA_VERSION)
    const sessionCorruptKeys = [...store.keys()].filter((k) => k.includes("session.json.corrupt-"))
    expect(sessionCorruptKeys.length).toBeGreaterThanOrEqual(1)
    expect(store.get(sessionCorruptKeys[0])).toBe("not valid json {[[")
  })

  it("propagates write failures and dispatches save error notification event", async () => {
    const errorListener = vi.fn()
    window.addEventListener(SETTINGS_SAVE_ERROR_EVENT, errorListener)

    // Simulate write failure by making localStorage throw
    vi.stubGlobal("localStorage", {
      getItem: () => null,
      setItem: () => {
        throw new Error("disk quota exceeded")
      },
      removeItem: () => {},
      clear: () => {},
    })

    await expect(saveSettingsPatch({ panelScope: "workspace" })).rejects.toMatchObject({
      code: "quotaExceeded",
    })
    expect(errorListener).toHaveBeenCalledTimes(1)

    await expect(saveWorkspaceConfigPatch({ theme: "custom-theme" })).rejects.toMatchObject({
      code: "quotaExceeded",
    })
    expect(errorListener).toHaveBeenCalledTimes(2)

    await expect(
      saveWorkspaces({ schemaVersion: 1, recent: [], lastOpened: "/vault" }),
    ).rejects.toMatchObject({ code: "quotaExceeded" })
    expect(errorListener).toHaveBeenCalledTimes(3)

    window.removeEventListener(SETTINGS_SAVE_ERROR_EVENT, errorListener)
  })

  it("migrates legacy unversioned settings and workspace config to schemaVersion 1", async () => {
    // Write legacy v0 settings without schemaVersion
    store.set(
      "amby:g:" + SETTINGS_FILE,
      JSON.stringify({
        panelScope: "workspace",
        defaultTheme: "solarized",
        prefs: { accent: "amber" },
      }),
    )

    const loaded = await loadSettings()
    expect(loaded.schemaVersion).toBe(1)
    expect(loaded.panelScope).toBe("workspace")
    expect(loaded.prefs.accent).toBe("amber")
    expect(loaded.prefs.updates.autoUpdate).toBe(true)

    // Write legacy v0 workspace config without schemaVersion
    store.set(
      "amby:vmeta:" + WORKSPACE_FILE,
      JSON.stringify({
        theme: "nord",
        customPresets: [],
      }),
    )

    const loadedWs = await loadWorkspaceConfig()
    expect(loadedWs.schemaVersion).toBe(1)
    expect(loadedWs.theme).toBe("nord")
  })

  it("preserves an explicit auto-update preference", async () => {
    store.set(
      "amby:g:" + SETTINGS_FILE,
      JSON.stringify({ prefs: { updates: { autoUpdate: false } } }),
    )

    expect((await loadSettings()).prefs.updates.autoUpdate).toBe(false)
  })

  it("defaults missing and invalid update channels to stable without changing auto-update", async () => {
    store.set(
      "amby:g:" + SETTINGS_FILE,
      JSON.stringify({ prefs: { updates: { autoUpdate: false, channel: "nightly" } } }),
    )

    expect((await loadSettings()).prefs.updates).toEqual({
      autoUpdate: false,
      channel: "stable",
      mobileData: false,
    })
    expect(normalizeAppPreferences({ updates: { autoUpdate: true } }).updates).toEqual({
      autoUpdate: true,
      channel: "stable",
      mobileData: false,
    })
  })

  it("keeps a known web search engine and falls back to Google", () => {
    expect(normalizeAppPreferences({}).webSearchEngine).toBe("google")
    expect(normalizeAppPreferences({ webSearchEngine: "bing" }).webSearchEngine).toBe("bing")
    expect(normalizeAppPreferences({ webSearchEngine: "nope" }).webSearchEngine).toBe("google")
  })

  it.each(["beta", "dev"])("preserves a valid %s update channel", (channel) => {
    expect(normalizeAppPreferences({ updates: { autoUpdate: false, channel } }).updates).toEqual({
      autoUpdate: false,
      channel,
      mobileData: false,
    })
  })

  it("allows mobile data only when the file says true, and reads old files without it", () => {
    const read = (updates: object) => normalizeAppPreferences({ updates }).updates.mobileData
    expect(read({ autoUpdate: true, channel: "beta" })).toBe(false)
    expect(read({ mobileData: "true" })).toBe(false)
    expect(read({ mobileData: 1 })).toBe(false)
    expect(read({ mobileData: true })).toBe(true)
  })

  it("normalizes persisted window and panel dimensions", () => {
    const prefs = normalizeAppPreferences({
      window: {
        width: 100,
        height: 10000,
        leftPanelWidth: 100,
        rightPanelWidth: 999,
        maximized: true,
      },
    })

    expect(prefs.window).toEqual({
      width: 640,
      height: 8192,
      leftPanelWidth: 250,
      rightPanelWidth: 520,
      maximized: true,
    })
  })

  it("follows the open file in the tree only when switched on", () => {
    expect(normalizeAppPreferences({}).autoRevealFile).toBe(false)
    expect(normalizeAppPreferences({ autoRevealFile: true }).autoRevealFile).toBe(true)
  })

  it("defaults tree guide lines on and preserves the explicit preference", () => {
    expect(normalizeAppPreferences({}).treeGuides).toBe(true)
  })

  it("defaults the delete mode to the system trash and rejects unknown values", () => {
    expect(normalizeAppPreferences({}).files.deleteMode).toBe("system")
    // К4 (docs/sync-plan.md): the old «Корзина хранилища» is read as «Переносить в архив».
    expect(normalizeAppPreferences({ files: { deleteMode: "vault" } }).files.deleteMode).toBe(
      "archive",
    )
    expect(normalizeAppPreferences({ files: { deleteMode: "archive" } }).files.deleteMode).toBe(
      "archive",
    )
    expect(normalizeAppPreferences({ files: { deleteMode: "permanent" } }).files.deleteMode).toBe(
      "permanent",
    )
    expect(normalizeAppPreferences({ files: { deleteMode: "wipe" } }).files.deleteMode).toBe(
      "system",
    )
    expect(normalizeAppPreferences({ treeGuides: false }).treeGuides).toBe(false)
  })

  it("preserves the explicit database gate without changing module layout", async () => {
    store.set(
      "amby:g:" + SETTINGS_FILE,
      JSON.stringify({ experimental: { databasesV1: true }, layout: { activeModules: null } }),
    )

    const loaded = await loadSettings()
    expect(loaded.experimental.databasesV1).toBe(true)
    expect(loaded.layout.activeModules).toBeNull()
  })

  it("serializes concurrent patches without erasing parallel fields", async () => {
    await saveSettingsPatch({ panelScope: "workspace" })

    // Trigger two concurrent patches simultaneously
    const p1 = saveSettingsPatch({ defaultTheme: "nord" })
    const p2 = saveSettingsPatch({ prefs: { ...(await loadSettings()).prefs, fontScale: "lg" } })

    await Promise.all([p1, p2])

    const result = await loadSettings()
    expect(result.panelScope).toBe("workspace")
    expect(result.defaultTheme).toBe("nord")
    expect(result.prefs.fontScale).toBe("lg")
  })

  it("serializes concurrent session saves and surfaces failed session save", async () => {
    const errorListener = vi.fn()
    window.addEventListener(SETTINGS_SAVE_ERROR_EVENT, errorListener)

    const session: Parameters<typeof saveSession>[0] = {
      schemaVersion: 1,
      tabs: [{ fileId: "note-1", title: "Note 1" }],
      activeFileId: "note-1",
      favorites: ["note-1"],
      viewModes: { "note-1": "live" },
      nestedNotesPlacements: {},
      locked: [],
      icons: { "note-1": "📝" },
    }

    await saveSession(session)
    const loaded = await loadSession("/test/vault")
    expect(loaded.tabs).toHaveLength(1)
    const raw = await settingsRepository.readVaultRaw(SESSION_FILE)
    expect(JSON.parse(raw ?? "{}")).not.toHaveProperty("icons")
    expect(JSON.parse(raw ?? "{}")).not.toHaveProperty("favorites")

    // Now fail subsequent session save
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: () => {
        throw new Error("read only filesystem")
      },
      removeItem: () => {},
      clear: () => {},
    })

    await expect(saveSession(session)).rejects.toMatchObject({ code: "unavailable" })
    expect(errorListener).toHaveBeenCalled()

    window.removeEventListener(SETTINGS_SAVE_ERROR_EVENT, errorListener)
  })

  it("normalizes and round-trips debug preferences", async () => {
    const defaultPrefs = normalizeAppPreferences({})
    expect(defaultPrefs.debug).toEqual({
      enabled: false,
      logLevel: "info",
      logToFile: false,
    })

    const customPrefs = normalizeAppPreferences({
      debug: {
        enabled: true,
        logLevel: "debug",
        logToFile: true,
      },
    })
    expect(customPrefs.debug).toEqual({
      enabled: true,
      logLevel: "debug",
      logToFile: true,
    })

    const invalidPrefs = normalizeAppPreferences({
      debug: {
        enabled: "yes" as unknown as boolean,
        logLevel: "invalid" as unknown as "info",
        logToFile: 123 as unknown as boolean,
      },
    })
    expect(invalidPrefs.debug).toEqual({
      enabled: false,
      logLevel: "info",
      logToFile: false,
    })
  })

  it("keeps the right panel on unless the settings turned it off", () => {
    expect(normalizeAppPreferences({}).docks.rightEnabled).toBe(true)
    // A file written before the setting existed has no such field.
    expect(
      normalizeAppPreferences({ docks: { leftPinned: false, rightPinned: true } }).docks,
    ).toEqual({ leftPinned: false, rightPinned: true, rightEnabled: true })
    expect(normalizeAppPreferences({ docks: { rightEnabled: false } }).docks.rightEnabled).toBe(
      false,
    )
    expect(
      normalizeAppPreferences({ docks: { rightEnabled: "no" as unknown as boolean } }).docks
        .rightEnabled,
    ).toBe(true)
  })
})

describe("answer length limit", () => {
  const base = {
    id: "m",
    label: "M",
    model: "x",
    baseUrl: "",
    credentialId: null,
    apiVersion: "",
  }
  it("gives a local model room to think before it answers, and keeps a cloud one at the short limit", () => {
    expect(resolveAiConfig({ ...base, provider: "lmstudio" }).maxTokens).toBe(4096)
    expect(resolveAiConfig({ ...base, provider: "openai" }).maxTokens).toBe(1024)
  })
})

describe("TREE-02: files.folderClickToggles", () => {
  it("defaults to false and keeps only a real boolean", () => {
    expect(normalizeAppPreferences({}).files.folderClickToggles).toBe(false)
    expect(
      normalizeAppPreferences({ files: { folderClickToggles: true } }).files.folderClickToggles,
    ).toBe(true)
    expect(
      normalizeAppPreferences({ files: { folderClickToggles: "yes" } } as never).files
        .folderClickToggles,
    ).toBe(false)
  })
})

describe("editor.notePages", () => {
  it("defaults to pages only in flagged notes and rejects unknown modes", () => {
    expect(normalizeAppPreferences({}).editor.notePages).toBe("flagged")
    for (const mode of ["off", "always", "flagged"] as const) {
      expect(normalizeAppPreferences({ editor: { notePages: mode } }).editor.notePages).toBe(mode)
    }
    expect(normalizeAppPreferences({ editor: { notePages: "h2" } }).editor.notePages).toBe(
      "flagged",
    )
  })
})

describe("the first launch and new vaults", () => {
  const store = new Map<string, string>()
  // The browser adapter has one vault. Scope its metadata to simulate switching vaults
  // while keeping the same global settings.
  let vault: string
  const keyFor = (key: string) => (key.startsWith("amby:vmeta:") ? vault + ":" + key : key)
  const workspaceKey = () => keyFor("amby:vmeta:" + WORKSPACE_FILE)

  beforeEach(() => {
    vault = "/first"
    store.clear()
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => store.get(keyFor(key)) ?? null,
      setItem: (key: string, value: string) => store.set(keyFor(key), value),
      removeItem: (key: string) => store.delete(keyFor(key)),
      key: (index: number) => [...store.keys()][index] ?? null,
      get length() {
        return store.size
      },
      clear: () => store.clear(),
    })
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("shows the welcome wizard on a fresh install only", async () => {
    expect((await loadSettings()).prefs.onboarding.completed).toBe(false)
    // Settings written by a build before the wizard: that person is not new.
    store.set("amby:g:" + SETTINGS_FILE, JSON.stringify({ prefs: { theme: "light" } }))
    expect((await loadSettings()).prefs.onboarding).toEqual({
      completed: true,
      starter: "standard",
      syncOfferPending: false,
    })
    expect(
      normalizeAppPreferences({ onboarding: { completed: false, starter: "writer" } }).onboarding,
    ).toMatchObject({ completed: false, starter: "writer" })
    expect(normalizeAppPreferences({ onboarding: { starter: "other" } }).onboarding.starter).toBe(
      "standard",
    )
  })

  it.each([
    ["writer", WRITER_MODULES, "custom"],
    ["minimal", [], "minimal"],
    ["standard", STANDARD_MODULES, "standard"],
    [undefined, STANDARD_MODULES, "standard"],
  ])("seeds each new vault from %s", async (starter, modules, profile) => {
    store.set(
      "amby:g:" + SETTINGS_FILE,
      JSON.stringify({
        prefs: { onboarding: { completed: true, starter } },
      }),
    )
    for (vault of ["/first", "/second"]) {
      expect(store.has(workspaceKey())).toBe(false)
      const config = await loadWorkspaceConfig()
      expect(config).toMatchObject({
        presetMigrationVersion: 1,
        profile: { id: profile },
        enabledModules: modules,
        layout: { activeModules: modules },
      })
      const [own] = config.customPresets
      expect(config.customPresets).toHaveLength(1)
      expect(own).toMatchObject({
        builtin: false,
        locked: false,
        activeModules: modules.map(toShortModuleId),
        layout: [],
      })
      expect(config.layout.activePresetId).toBe(own.id)
      const saved = JSON.parse(store.get(workspaceKey())!)
      expect(saved.profile.snapshot.modules).toEqual(modules)
      expect(saved.profile.snapshot).not.toHaveProperty("signature")
      expect(await loadWorkspaceConfig()).toMatchObject({
        customPresets: [own],
        enabledModules: modules,
        layout: config.layout,
      })
    }
  })

  it("ignores a legacy signature on read and drops it only when replacing the snapshot", async () => {
    const snapshot = {
      version: "1.0.0",
      catalogRevision: "2026-11-21",
      appliedAt: "2026-11-21T00:00:00.000Z",
      modules: ["amby.tags"],
      futureSnapshot: { keep: true },
    }
    const signature = {
      keyId: "amby-official-2026-11",
      sig: "ed25519:6c9bf88d5e87a2d9c0e2a3456789abcdef0123456789abcdef0123456789abcdef",
    }
    const profile = {
      id: "standard",
      catalogRevision: snapshot.catalogRevision,
      snapshot,
      futureProfile: true,
    } as const
    const workspace = {
      presetMigrationVersion: 1,
      enabledModules: snapshot.modules,
      futureWorkspace: true,
      profile,
    }
    store.set(workspaceKey(), JSON.stringify(workspace))
    const unsigned = await loadWorkspaceConfig()
    const legacy = JSON.stringify({
      ...workspace,
      profile: { ...profile, snapshot: { ...snapshot, signature } },
    })
    store.set(workspaceKey(), legacy)
    expect(await loadWorkspaceConfig()).toEqual(unsigned)
    expect(unsigned.profile).toEqual({ id: "standard", catalogRevision: snapshot.catalogRevision })
    expect(unsigned.enabledModules).toEqual(["amby.tags"])
    expect(store.get(workspaceKey())).toBe(legacy)

    await saveWorkspaceConfigPatch({ theme: "light" })
    expect(JSON.parse(store.get(workspaceKey())!).profile.snapshot).toEqual({
      ...snapshot,
      signature,
    })

    const replacement = {
      version: snapshot.version,
      catalogRevision: snapshot.catalogRevision,
      appliedAt: "2026-11-22T00:00:00.000Z",
      modules: snapshot.modules,
    }
    await saveWorkspaceConfigPatch({ profile: { id: "standard", snapshot: replacement } })
    const saved = JSON.parse(store.get(workspaceKey())!)
    expect(saved).toMatchObject({ ...workspace, theme: "light", profile: { futureProfile: true } })
    expect(saved.profile.snapshot).toEqual({ ...snapshot, ...replacement })
  })

  it("uses the wizard choice when opening starts before its settings save completes", async () => {
    const save = saveSettingsPatch({
      prefs: {
        ...DEFAULT_PREFS,
        onboarding: { completed: true, starter: "writer", syncOfferPending: false },
      },
    })
    const [config] = await Promise.all([loadWorkspaceConfig(), save])
    expect(config.enabledModules).toEqual(WRITER_MODULES)
  })

  it("keeps the existing preset when another writer initializes the vault first", async () => {
    const existing = {
      layout: { activePresetId: "existing" },
      customPresets: [{ id: "existing", activeModules: ["tags"], layout: [] }],
      enabledModules: ["amby.tags"],
      presetMigrationVersion: 1,
    }
    const original = JSON.stringify(existing)
    const compareWrite = settingsRepository.compareWriteWorkspaceConfig.bind(settingsRepository)
    const write = vi
      .spyOn(settingsRepository, "compareWriteWorkspaceConfig")
      .mockImplementationOnce((expected, config, generation) => {
        store.set(workspaceKey(), original)
        return compareWrite(expected, config, generation)
      })
    try {
      expect(await loadWorkspaceConfig()).toMatchObject(existing)
      expect(store.get(workspaceKey())).toBe(original)
    } finally {
      write.mockRestore()
    }
  })

  it.each([
    {
      layout: { activePresetId: "mine" },
      customPresets: [{ id: "mine", activeModules: ["tags"], layout: [] }],
      enabledModules: ["amby.tags"],
      presetMigrationVersion: 1,
    },
    { layout: { activePresetId: "standard" }, customPresets: [] },
  ])("leaves an existing workspace to its own preset or migration", async (existing) => {
    store.set(
      "amby:g:" + SETTINGS_FILE,
      JSON.stringify({
        prefs: { onboarding: { completed: true, starter: "minimal" } },
      }),
    )
    const original = JSON.stringify({ ...existing, unknown: true }, null, 2)
    store.set(workspaceKey(), original)
    expect(await loadWorkspaceConfig()).toMatchObject(existing)
    expect(store.get(workspaceKey())).toBe(original)
  })

  it("registers Creative Workshop from the local dev checkout when seeding a Writer vault in dev mode, but not in packaged mode", async () => {
    store.set(
      "amby:g:" + SETTINGS_FILE,
      JSON.stringify({
        prefs: { onboarding: { completed: true, starter: "writer" } },
      }),
    )
    const devDef = {
      manifest: {
        formatVersion: 1,
        id: "amby.creative",
        name: "Creative Studio",
        version: "0.1.10",
        publisher: "Amby",
        kind: "official" as const,
        apiVersion: 1,
        minAppVersion: "0.1.10",
        permissions: [],
      },
      activate: () => {},
    }

    // 1. Packaged build: Writer keeps amby.creative in workspace.json, never registers bundled source.
    vi.spyOn(pluginControls, "isPackagedPluginInstall").mockReturnValue(true)
    const devSpy = vi
      .spyOn(devPluginSources, "loadDevPluginSource")
      .mockResolvedValue({ definition: devDef, styleSource: null })
    vault = "/writer-packaged"
    const packagedConfig = await loadWorkspaceConfig()
    expect(packagedConfig.enabledModules).toEqual(WRITER_MODULES)
    expect(packagedConfig.customPresets[0].activeModules).toContain("creative")
    expect(devSpy).not.toHaveBeenCalled()
    expect(store.has("amby:g:" + MODULES_REGISTRY_FILE)).toBe(false)

    // 2. Dev build with local checkout: registers amby.creative in modules.json so it activates.
    vi.mocked(pluginControls.isPackagedPluginInstall).mockReturnValue(false)
    vault = "/writer-dev"
    const devConfig = await loadWorkspaceConfig()
    expect(devConfig.enabledModules).toEqual(WRITER_MODULES)
    expect(devSpy).toHaveBeenCalledTimes(1)
    expect(devSpy).toHaveBeenCalledWith("amby.creative")
    const reg = JSON.parse(store.get("amby:g:" + MODULES_REGISTRY_FILE)!)
    expect(Object.keys(reg.installed)).toEqual(
      expect.arrayContaining([...BUILTIN_MODULE_IDS, "amby.creative"]),
    )
    expect(reg.installed["amby.creative"].source).toBe("builtin")
  })
})

describe("interface language preferences", () => {
  it("accepts every registered language and preserves the previous fallback for unknown codes", () => {
    for (const { code } of SUPPORTED_LANGUAGES) {
      expect(normalizeAppPreferences({ language: code }).language).toBe(code)
    }
    expect(normalizeAppPreferences({ language: "xx-ZZ" }).language).toBe(DEFAULT_PREFS.language)
  })

  it("uses the first supported system language when a preference is absent", () => {
    expect(systemLanguage(["fi-FI", "de-AT", "en-US"])).toBe("de")
    expect(systemLanguage(["zh-Hant-HK", "ja-JP"])).toBe("ja")
    expect(systemLanguage(["zh-Hans-CN"])).toBe("zh-CN")
    expect(systemLanguage(["pt-PT"])).toBe("pt-BR")
    expect(systemLanguage(["ko-KR"])).toBe("ko")
    expect(systemLanguage(["fi-FI"])).toBe("en")
    expect(normalizeAppPreferences({}).language).toBe(systemLanguage())
  })
})

describe("installed theme migration", () => {
  const legacyTheme = {
    format: "amby-theme",
    version: 1,
    id: "forest",
    name: "Forest",
    mode: "dark",
    tokens: { "--background": "150 20% 8%" },
    extension: { order: ["keep", null], nested: { value: 4 } },
  }
  const store = new Map<string, string>()
  beforeEach(() => {
    store.clear()
    useAppNoticesStore.setState({ notices: [] })
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, value),
    })
  })
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it("backs up the exact settings, keeps selected IDs and passes through the legacy themes on saves", async () => {
    const themes = String.raw`[ { "extension": { "big": 9007199254740993, "escaped": "\u0061" }, "format": "amby-theme", "version": 1, "id": "forest", "name": "Forest", "mode": "dark", "tokens": { "--background": "150 20% 8%" } } ]`
    const original = `\uFEFF{\r\n  "defaultTheme": "forest", "prefs": { "theme": "forest" }, "themes": ${themes}\r\n}\r\n`
    await settingsRepository.writeGlobalRaw(SETTINGS_FILE, original)
    const loaded = await loadSettings()
    expect(loaded.prefs.theme).toBe("forest")
    expect(loaded.defaultTheme).toBe("forest")
    expect(loaded.themeLibrary?.themes).toMatchObject([{ id: "forest", version: 2 }])
    const backup = [...store].find(([name]) => name.includes(".corrupt-"))
    expect(backup?.[1]).toBe(original)
    await saveSettingsPatch({ prefs: { ...loaded.prefs, fontSize: 110 } })
    expect(await settingsRepository.readGlobalRaw(SETTINGS_FILE)).toContain(`"themes": ${themes}`)
  })

  const bundledV1 = Object.values(
    import.meta.glob<{ id: string }>("@/themes/fixtures/v1/*.json", {
      eager: true,
      import: "default",
    }),
  )
  it.each(bundledV1)("migrates $id fully without posting a notice", async (theme) => {
    await settingsRepository.saveGlobalJSON(SETTINGS_FILE, { themes: [theme] })
    const { themeLibrary } = await loadSettings()
    expect(themeLibrary?.migration).toMatchObject({
      converted: 1,
      partial: 0,
      failed: 0,
      ...(theme.id === "gruvbox" && { mergedOrDropped: 3 }),
    })
    expect(useAppNoticesStore.getState().notices).toEqual([])
  })

  it("records partial and failed conversions and never re-runs after an older build edits themes", async () => {
    const themes = [
      { ...legacyTheme, tokens: { ...legacyTheme.tokens, "--foreground": "invalid" } },
      { ...legacyTheme, id: "failed", tokens: { "--made-up": "orange" } },
    ]
    await settingsRepository.saveGlobalJSON(SETTINGS_FILE, { themes })
    const announce = vi.spyOn(useNoticeToastStore.getState(), "announce")
    const post = vi.spyOn(useAppNoticesStore.getState(), "post")
    const first = await loadSettings()
    expect(first.themeLibrary?.migration).toMatchObject({
      from: 1,
      converted: 0,
      partial: 1,
      failed: 1,
      failedIds: ["failed"],
    })
    const raw = JSON.parse((await settingsRepository.readGlobalRaw(SETTINGS_FILE))!)
    raw.themes.push({ ...legacyTheme, id: "older-build" })
    await settingsRepository.saveGlobalJSON(SETTINGS_FILE, raw)
    expect((await loadSettings()).themeLibrary).toEqual(first.themeLibrary)
    expect(post).toHaveBeenCalledOnce()
    expect(announce).not.toHaveBeenCalled()
    expect(useAppNoticesStore.getState().notices).toMatchObject([
      { level: "warning", titleKey: "notices.app.themeMigration.title" },
    ])
    expect([...store.keys()].filter((name) => name.includes(".corrupt-"))).toHaveLength(1)
  })

  it("leaves settings unchanged when publication fails and retries on the next load", async () => {
    const initial = JSON.stringify({ themes: [legacyTheme] })
    await settingsRepository.writeGlobalRaw(SETTINGS_FILE, initial)
    const originalCompare = settingsRepository.compareWriteGlobalRaw.bind(settingsRepository)
    const compare = vi.spyOn(settingsRepository, "compareWriteGlobalRaw")
    compare.mockImplementation(async (file, before, content) => {
      if (file === SETTINGS_FILE) throw new Error("writeFailed")
      return originalCompare(file, before, content)
    })
    await expect(loadSettings()).rejects.toThrow("writeFailed")
    expect(await settingsRepository.readGlobalRaw(SETTINGS_FILE)).toBe(initial)
    compare.mockRestore()
    expect((await loadSettings()).themeLibrary?.migration?.converted).toBe(1)
    expect((await loadSettings()).themeLibrary?.themes[0].id).toBe("forest")
  })

  it("does not publish when the mandatory backup fails", async () => {
    const initial = JSON.stringify({ themes: [legacyTheme] })
    await settingsRepository.writeGlobalRaw(SETTINGS_FILE, initial)
    const compare = vi
      .spyOn(settingsRepository, "compareWriteGlobalRaw")
      .mockRejectedValueOnce(new Error("backupFailed"))
    await expect(loadSettings()).rejects.toThrow("backupFailed")
    expect(compare).toHaveBeenCalledTimes(1)
    expect(await settingsRepository.readGlobalRaw(SETTINGS_FILE)).toBe(initial)
    expect(useAppNoticesStore.getState().notices).toEqual([])
  })

  it("preflights the newer source again if another window changes the file during migration", async () => {
    const source = JSON.stringify({ themes: [legacyTheme] })
    await settingsRepository.writeGlobalRaw(SETTINGS_FILE, source)
    const changed = JSON.stringify({ themes: [legacyTheme, { ...legacyTheme, id: "another" }] })
    const originalCompare = settingsRepository.compareWriteGlobalRaw.bind(settingsRepository)
    let changePending = true
    vi.spyOn(settingsRepository, "compareWriteGlobalRaw").mockImplementation(
      async (file, before, content) => {
        if (file === SETTINGS_FILE && changePending) {
          changePending = false
          await settingsRepository.writeGlobalRaw(SETTINGS_FILE, changed)
        }
        return originalCompare(file, before, content)
      },
    )
    const [first, second] = await Promise.all([loadSettings(), loadSettings()])
    expect(first.themeLibrary?.themes.map((theme) => theme.id)).toEqual(["forest", "another"])
    expect(first).toEqual(second)
    expect(await settingsRepository.readGlobalRaw(first.themeLibrary!.migration!.backup)).toBe(
      changed,
    )
  })

  it("treats a v2 marker as complete even when its theme list is malformed", async () => {
    const raw = JSON.stringify({
      themes: [legacyTheme],
      themeLibrary: { version: 2, themes: null },
    })
    await settingsRepository.writeGlobalRaw(SETTINGS_FILE, raw)
    expect((await loadSettings()).themeLibrary).toEqual({ version: 2, themes: [] })
    expect(await settingsRepository.readGlobalRaw(SETTINGS_FILE)).toBe(raw)
    expect(store.size).toBe(1)
  })

  it("passes through a legacy value of any JSON shape and a library from a newer build", async () => {
    const raw = String.raw`{"the\u006des" : { "anotherConsumer": [ 9007199254740993, null ] }, "themeLibrary": {"version":3,"other":[1,2]}}`
    await settingsRepository.writeGlobalRaw(SETTINGS_FILE, raw)
    await saveSettingsPatch({ defaultTheme: "forest" })
    const saved = await settingsRepository.readGlobalRaw(SETTINGS_FILE)
    expect(saved).toContain('"themes": { "anotherConsumer": [ 9007199254740993, null ] }')
    expect(saved).toContain('"themeLibrary": {"version":3,"other":[1,2]}')
    expect((await loadSettings()).themeLibrary).toBeUndefined()
    expect(store.size).toBe(1)
  })

  it("does not create a backup on a fresh install", async () => {
    expect((await loadSettings()).themeLibrary).toEqual({ version: 2, themes: [] })
    expect(store.size).toBe(0)
    await saveSettingsPatch({ prefs: DEFAULT_PREFS })
    expect((await loadSettings()).themeLibrary).toEqual({ version: 2, themes: [] })
    expect([...store.keys()].some((name) => name.includes(".corrupt-"))).toBe(false)
  })
})

describe("glass effects preference", () => {
  it("is off by default on every platform", () => {
    expect(DEFAULT_PREFS.glassEffects).toBe(false)
  })

  it("keeps a stored choice and is off for files without one", () => {
    expect(normalizeAppPreferences({ glassEffects: false }).glassEffects).toBe(false)
    expect(normalizeAppPreferences({ glassEffects: true }).glassEffects).toBe(true)
    expect(normalizeAppPreferences({}).glassEffects).toBe(false)
  })

  it("keeps a known glass style and falls back to liquid for missing or unknown values", () => {
    expect(DEFAULT_PREFS.glassStyle).toBe("liquid")
    expect(normalizeAppPreferences({ glassStyle: "frosted" }).glassStyle).toBe("frosted")
    expect(normalizeAppPreferences({ glassStyle: "clear" }).glassStyle).toBe("clear")
    expect(normalizeAppPreferences({}).glassStyle).toBe("liquid")
    expect(normalizeAppPreferences({ glassStyle: "neon" }).glassStyle).toBe("liquid")
    expect(normalizeAppPreferences({ glassStyle: 3 }).glassStyle).toBe("liquid")
  })
})

it("defaults automatic plugin updates off and accepts only a boolean true", () => {
  expect(DEFAULT_PREFS.pluginAutoUpdate).toBe(false)
  expect(normalizeAppPreferences({}).pluginAutoUpdate).toBe(false)
  expect(normalizeAppPreferences({ pluginAutoUpdate: "true" }).pluginAutoUpdate).toBe(false)
  expect(normalizeAppPreferences({ pluginAutoUpdate: true }).pluginAutoUpdate).toBe(true)
  expect(DEFAULT_PREFS.pluginSafeMode).toBe(false)
  expect(normalizeAppPreferences({}).pluginSafeMode).toBe(false)
  expect(normalizeAppPreferences({ pluginSafeMode: true }).pluginSafeMode).toBe(true)
})

it("keeps a separate default width for database pages", () => {
  expect(DEFAULT_PREFS.editor.databaseContentWidth).toBe("full")
  expect(normalizeAppPreferences({}).editor.databaseContentWidth).toBe("full")
  const prefs = normalizeAppPreferences({
    editor: { contentWidth: "wide", databaseContentWidth: "normal" },
  })
  expect(prefs.editor.contentWidth).toBe("wide")
  expect(prefs.editor.databaseContentWidth).toBe("normal")
  expect(
    normalizeAppPreferences({ editor: { databaseContentWidth: "huge" } }).editor
      .databaseContentWidth,
  ).toBe("full")
})

it("starts the phone on the last note unless the file list is chosen", () => {
  expect(DEFAULT_PREFS.startup.mobileStartView).toBe("last-note")
  expect(normalizeAppPreferences({}).startup.mobileStartView).toBe("last-note")
  expect(
    normalizeAppPreferences({ startup: { mobileStartView: "file-list" } }).startup.mobileStartView,
  ).toBe("file-list")
  expect(
    normalizeAppPreferences({ startup: { mobileStartView: "dashboard" } }).startup.mobileStartView,
  ).toBe("last-note")
})

it("keeps the workspace in its frame until it is pinned", () => {
  expect(normalizeAppPreferences({}).pinWorkspace).toBe(false)
  expect(normalizeAppPreferences({ pinWorkspace: true }).pinWorkspace).toBe(true)
})

it("requires a boolean opt-in for developer tools", () => {
  expect(DEFAULT_PREFS.devtools).toBe(false)
  expect(normalizeAppPreferences({}).devtools).toBe(false)
  expect(normalizeAppPreferences({ devtools: "true" }).devtools).toBe(false)
  expect(normalizeAppPreferences({ devtools: true }).devtools).toBe(true)
})
