import { describe, expect, it, vi } from "vitest"
import * as storage from "@/lib/storage"
import { editorTargets, type EditorTarget } from "./editor-targets"
import { ModuleHost } from "./module-host"
import { PluginApiError } from "./plugin-error"
import type { PluginSettingsService } from "./plugin-settings"
import { QuarantineManager, SafeModeState } from "./safe-mode"
import type { ExtensionApi } from "./sdk"

async function activate(vault: string | null = "/vault") {
  const host = new ModuleHost({
    quarantine: new QuarantineManager(),
    safeMode: new SafeModeState(),
  })
  const saved: Record<string, unknown> = {}
  const service: PluginSettingsService = {
    read: async (scope) => saved[scope],
    update: async (scope, _id, change) => {
      saved[scope] = change(saved[scope])
    },
  }
  host.setSettingsService(service)
  let api: ExtensionApi | undefined
  host.registerModule({
    manifest: {
      formatVersion: 1,
      id: "amby.graph",
      name: "Voice",
      version: "1.0.0",
      publisher: "Test",
      kind: "official",
      minAppVersion: "0.1.10",
      permissions: [],
    },
    activate: (value) => {
      api = value
    },
  })
  await host.syncWithWorkspace(["amby.graph"], vault)
  return { host, api: api!, saved }
}

const code = (value: string) => expect.objectContaining({ code: value })

describe("plugin commands", () => {
  it("registers under the plugin's ID and disappears with the plugin", async () => {
    const { host, api } = await activate()
    api.commands.registerCommand({ id: "record", title: "Record", run: vi.fn() })
    expect(host.pluginCommands.getAll().map(({ key }) => key)).toEqual(["amby.graph:record"])
    await host.syncWithWorkspace([], "/vault")
    expect(host.pluginCommands.getAll()).toEqual([])
  })

  it("refuses duplicate names, bad names and shortcuts the app keeps", async () => {
    const { api } = await activate()
    const command = { id: "record", title: "Record", run: vi.fn() }
    const unregister = api.commands.registerCommand(command)
    expect(() => api.commands.registerCommand(command)).toThrow(PluginApiError)
    unregister()
    expect(() => api.commands.registerCommand(command)).not.toThrow()
    expect(() => api.commands.registerCommand({ ...command, id: "a:b" })).toThrow(PluginApiError)
    for (const defaultShortcut of ["K", "Mod+C", "Shift+A", "Mod+Shift+Z", "shift+mod+d"]) {
      expect(() =>
        api.commands.registerCommand({ ...command, id: "other", defaultShortcut }),
      ).toThrow(PluginApiError)
    }
    for (const [index, defaultShortcut] of ["Mod+Shift+D", "Mod+Alt+Space", "F6"].entries()) {
      expect(() =>
        api.commands.registerCommand({ ...command, id: `ok${index}`, defaultShortcut }),
      ).not.toThrow()
    }
  })
})

describe("plugin settings", () => {
  it("merges keys, removes undefined ones and tells the listeners", async () => {
    const { api, saved } = await activate()
    const changed = vi.fn()
    api.settings.onChange(changed)
    await expect(api.settings.read("vault")).resolves.toEqual({})
    await api.settings.update("vault", { a: 1, b: { c: 2 } })
    await api.settings.update("vault", { a: undefined, d: 3 })
    expect(saved.vault).toEqual({ b: { c: 2 }, d: 3 })
    expect(changed.mock.calls).toEqual([["vault"], ["vault"]])
    const read = await api.settings.read("vault")
    read.d = 9
    expect(saved.vault).toEqual({ b: { c: 2 }, d: 3 })
  })

  it("refuses too much data, no vault and a plugin that was turned off", async () => {
    const { host, api } = await activate()
    await expect(api.settings.update("device", { a: "x".repeat(300_000) })).rejects.toEqual(
      code("tooLarge"),
    )
    await host.syncWithWorkspace([], "/vault")
    await expect(api.settings.read("device")).rejects.toEqual(code("cancelled"))
    const closed = await activate(null)
    await expect(closed.api.settings.read("vault")).rejects.toEqual(code("unavailable"))
    await expect(closed.api.settings.read("device")).resolves.toEqual({})
  })

  it("reports a failed save with a stable code and not the raw error", async () => {
    const { host, api } = await activate()
    host.setSettingsService({
      read: async () => ({}),
      update: async () => {
        throw new Error("/Users/someone/secret")
      },
    })
    const failure = await api.settings.update("vault", { a: 1 }).catch((error: unknown) => error)
    expect(failure).toEqual(code("failed"))
    expect(String(failure)).not.toContain("secret")
  })
})

describe("plugin editor target", () => {
  it("follows the editor used last and lets go of the place when the plugin is turned off", async () => {
    const { host, api } = await activate()
    expect(api.editor.captureTarget()).toBeNull()
    const target: EditorTarget = {
      noteId: "n1",
      insertText: vi.fn(() => "inserted" as const),
      release: vi.fn(),
    }
    const port = editorTargets.register({ capture: () => target })
    try {
      expect(api.editor.captureTarget()).toBeNull()
      port.used()
      const captured = api.editor.captureTarget()!
      expect(captured.noteId).toBe("n1")
      expect(captured.insertText("a\r\nb")).toBe("inserted")
      expect(target.insertText).toHaveBeenCalledWith("a\nb")
      await host.syncWithWorkspace([], "/vault")
      expect(target.release).toHaveBeenCalledOnce()
      expect(captured.insertText("late")).toBe("targetGone")
      expect(target.insertText).toHaveBeenCalledOnce()
    } finally {
      port.unregister()
    }
  })
})

it("does not check permissions: a plugin runs with the access of the app", async () => {
  const { api } = await activate()
  expect(api.hasPermission("vault.write")).toBe(true)
  expect(() => api.requirePermission("vault.write")).not.toThrow()
  await expect(api.readFile("../outside.md")).rejects.toThrow("Path traversal")
})

it("replaces a file only over the revision the plugin read", async () => {
  vi.spyOn(storage, "getFileRevision").mockResolvedValue("r1")
  const write = vi.spyOn(storage, "writeFile").mockResolvedValue("r2")
  try {
    const { api } = await activate()
    const expectedRevision = await api.getFileRevision("data/a.json")
    await expect(api.writeFile("data/a.json", "{}", { expectedRevision })).resolves.toBe("r2")
    expect(write).toHaveBeenCalledWith("/vault/data/a.json", "{}", undefined, "r1")
  } finally {
    vi.restoreAllMocks()
  }
})

it("answers which capabilities this app has", async () => {
  const { api } = await activate()
  expect(api.supports("commands")).toBe(true)
  expect(api.supports("settings")).toBe(true)
  expect(api.supports("speech" as never)).toBe(false)
})
