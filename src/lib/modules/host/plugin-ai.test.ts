import { afterEach, describe, expect, it, vi } from "vitest"
import { AI_MODULE_DEFINITION } from "@/components/workspace/ai/ai-module"
import { ModuleHost } from "./module-host"
import { PluginAiError, type PluginAiService } from "./plugin-ai"
import { QuarantineManager, SafeModeState } from "./safe-mode"
import { SecurityPermissionError, type ExtensionApi, type ModuleDefinition } from "./sdk"
import type { ModulePermission } from "../types"

afterEach(() => vi.restoreAllMocks())

async function activate(
  permissions: ModulePermission[],
  service: PluginAiService,
  modules = ["amby.ai", "amby.graph"],
) {
  const host = new ModuleHost({
    quarantine: new QuarantineManager(),
    safeMode: new SafeModeState(),
  })
  host.setAiService(service)
  let api: ExtensionApi | undefined
  const plugin: ModuleDefinition = {
    manifest: {
      formatVersion: 1,
      id: "amby.graph",
      name: "Voice",
      version: "1.0.0",
      publisher: "Test",
      kind: "official",
      minAppVersion: "0.1.10",
      permissions,
    },
    activate: (value) => {
      api = value
    },
  }
  host.registerModule(AI_MODULE_DEFINITION)
  host.registerModule(plugin)
  await host.syncWithWorkspace(modules, "/vault")
  return { host, api: api! }
}

const model = { id: "m1", label: "Local", local: true, isDefault: true }

function service(): PluginAiService {
  return {
    listModels: vi.fn(async () => [model]),
    chat: vi.fn(async () => "Hello"),
  }
}

describe("plugin AI access", () => {
  it("answers through the host service", async () => {
    const ai = service()
    const { api } = await activate(["ai.chat"], ai)
    const messages = [{ role: "user" as const, content: "Hi" }]
    await expect(api.ai.listModels()).resolves.toEqual([model])
    await expect(api.ai.chat({ messages, system: "Be brief" })).resolves.toBe("Hello")
    expect(ai.chat).toHaveBeenCalledWith(
      expect.objectContaining({ messages, system: "Be brief", signal: expect.any(AbortSignal) }),
    )
  })

  it("needs the declared permission", async () => {
    const ai = service()
    const { api } = await activate([], ai)
    await expect(api.ai.chat({ messages: [] })).rejects.toBeInstanceOf(SecurityPermissionError)
    await expect(api.ai.listModels()).rejects.toBeInstanceOf(SecurityPermissionError)
    await expect(api.dictation.start()).rejects.toBeInstanceOf(SecurityPermissionError)
    expect(ai.chat).not.toHaveBeenCalled()
  })

  it("sends nothing while the person keeps the AI module off", async () => {
    const ai = service()
    const { api } = await activate(["ai.chat"], ai, ["amby.graph"])
    expect(api.ai.isEnabled()).toBe(false)
    const error = await api.ai.chat({ messages: [] }).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(PluginAiError)
    expect(error).toMatchObject({ code: "disabled" })
    expect(ai.chat).not.toHaveBeenCalled()
  })

  it("stops running requests when the plugin is turned off, and starts no new ones", async () => {
    const ai = service()
    let signal: AbortSignal | undefined
    vi.mocked(ai.chat).mockImplementation(
      (request) =>
        new Promise((_resolve, reject) => {
          signal = request.signal
          request.signal.addEventListener("abort", () => reject(new PluginAiError("cancelled", "")))
        }),
    )
    const { host, api } = await activate(["ai.chat"], ai)
    const running = api.ai.chat({ messages: [] }).catch((caught: unknown) => caught)
    await host.syncWithWorkspace(["amby.ai"], "/vault")
    expect(signal?.aborted).toBe(true)
    await expect(running).resolves.toMatchObject({ code: "cancelled" })
    await expect(api.ai.chat({ messages: [] })).rejects.toMatchObject({ code: "cancelled" })
    expect(ai.chat).toHaveBeenCalledTimes(1)
  })

  it("passes the plugin's own cancellation on", async () => {
    const ai = service()
    const { api } = await activate(["ai.chat"], ai)
    const controller = new AbortController()
    let signal: AbortSignal | undefined
    vi.mocked(ai.chat).mockImplementation(async (request) => {
      signal = request.signal
      controller.abort()
      return ""
    })
    await api.ai.chat({ messages: [], signal: controller.signal })
    expect(signal?.aborted).toBe(true)
  })
})
