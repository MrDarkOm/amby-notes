import { beforeEach, describe, expect, it, vi } from "vitest"
import { PluginAiError } from "@/lib/modules/host/plugin-ai"
import type { AiModel } from "../app-config"

const mocks = vi.hoisted(() => ({ settings: vi.fn(), chat: vi.fn() }))
vi.mock("../app-config", async (original) => ({
  ...(await original<typeof import("../app-config")>()),
  loadSettings: mocks.settings,
}))
vi.mock("@/lib/ai", async (original) => ({
  ...(await original<typeof import("@/lib/ai")>()),
  aiChat: mocks.chat,
}))

import { AiRequestError } from "@/lib/ai"
import { pluginAiService } from "./plugin-ai-service"

const model = (id: string, provider: string, baseUrl = ""): AiModel => ({
  id,
  label: `Model ${id}`,
  provider,
  model: id,
  baseUrl,
  credentialId: `secret-${id}`,
  apiVersion: "",
})
const request = () => ({
  messages: [{ role: "user" as const, content: "Hi" }],
  signal: new AbortController().signal,
})

beforeEach(() => {
  mocks.chat.mockReset().mockResolvedValue("Answer")
  mocks.settings.mockResolvedValue({
    ai: {
      models: [model("cloud", "openai"), model("local", "ollama"), model("agent", "claude-code")],
      activeModelId: "local",
    },
  })
})

describe("plugin AI service", () => {
  it("lists models without connection details and without command-line agents", async () => {
    expect(await pluginAiService.listModels()).toEqual([
      { id: "cloud", label: "Model cloud", local: false, isDefault: false },
      { id: "local", label: "Model local", local: true, isDefault: true },
    ])
  })

  it("uses the person's own model unless the plugin names another", async () => {
    await pluginAiService.chat(request())
    expect(mocks.chat.mock.calls[0][0]).toMatchObject({ internalModelId: "local" })
    await pluginAiService.chat({ ...request(), modelId: "cloud" })
    expect(mocks.chat.mock.calls[1][0]).toMatchObject({ internalModelId: "cloud" })
  })

  it("never picks another model by itself", async () => {
    mocks.settings.mockResolvedValue({
      ai: {
        models: [model("cloud", "openai"), model("agent", "claude-code")],
        activeModelId: "agent",
      },
    })
    await expect(pluginAiService.chat(request())).rejects.toMatchObject({ code: "noModel" })
    await expect(pluginAiService.chat({ ...request(), modelId: "removed" })).rejects.toMatchObject({
      code: "noModel",
    })
    expect(mocks.chat).not.toHaveBeenCalled()
  })

  it("turns failures into stable codes", async () => {
    mocks.chat.mockRejectedValueOnce(new AiRequestError({ code: "network", provider: "openai" }))
    const error = await pluginAiService.chat(request()).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(PluginAiError)
    expect(error).toMatchObject({ code: "network" })
    const controller = new AbortController()
    controller.abort()
    mocks.chat.mockRejectedValueOnce(new Error("Request cancelled"))
    await expect(
      pluginAiService.chat({ ...request(), signal: controller.signal }),
    ).rejects.toMatchObject({ code: "cancelled" })
  })
})
