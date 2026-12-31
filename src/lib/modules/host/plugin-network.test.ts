import { describe, expect, it, vi } from "vitest"
import type { PluginHttpRequest } from "@/lib/storage/plugin-port"
import { createPluginNetworkApi, type PluginHttpTransport } from "./plugin-network"
import { createPluginSecretsApi, type PluginSecretStore } from "./plugin-secrets"

const code = (value: string) => expect.objectContaining({ code: value })
const answer = { status: 200, url: "https://a.test/end", headers: [], bodyBase64: "" }

function setup(request: PluginHttpTransport["request"]) {
  const lifetime = new AbortController()
  const transport = { request: vi.fn(request), cancel: vi.fn(async () => {}) }
  const api = createPluginNetworkApi({ transport, lifetime: lifetime.signal })
  const sent = (): PluginHttpRequest => transport.request.mock.calls[0][0]
  return { api, transport, lifetime, sent }
}

describe("api.network", () => {
  it("sends text and bytes unchanged and answers with a Response", async () => {
    const body = JSON.stringify({ text: "Привет" })
    const { api, sent } = setup(async (request) => ({
      status: "ok",
      data: {
        ...answer,
        status: 404,
        headers: [["content-type", "application/json"]],
        bodyBase64: request.bodyBase64!,
      },
    }))
    const response = await api.fetch("https://a.test", {
      method: "post",
      headers: { "Content-Type": "application/json", "X-Key": "1" },
      body,
    })
    expect(sent()).toMatchObject({
      url: "https://a.test",
      method: "POST",
      headers: [
        ["content-type", "application/json"],
        ["x-key", "1"],
      ],
      timeoutMs: null,
    })
    expect(response.ok).toBe(false)
    expect(response.status).toBe(404)
    expect(response.url).toBe("https://a.test/end")
    await expect(response.json()).resolves.toEqual({ text: "Привет" })
  })

  it("carries large binary data", async () => {
    const bytes = Uint8Array.from({ length: 100_000 }, (_, index) => index % 256)
    const { api } = setup(async (request) => ({
      status: "ok",
      data: { ...answer, bodyBase64: request.bodyBase64! },
    }))
    const response = await api.fetch("https://a.test", { method: "PUT", body: bytes })
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes)
  })

  it("names the content type of a form and accepts an answer without a body", async () => {
    const { api, sent } = setup(async () => ({ status: "ok", data: { ...answer, status: 204 } }))
    const response = await api.fetch("https://a.test", {
      method: "POST",
      body: new URLSearchParams({ q: "a b" }),
    })
    expect(response.status).toBe(204)
    expect(sent().headers[0][1]).toContain("application/x-www-form-urlencoded")
    expect(atob(sent().bodyBase64!)).toBe("q=a+b")
  })

  it("turns failures into stable codes", async () => {
    const kinds = {
      invalidRequest: "invalidArgument",
      tooLarge: "tooLarge",
      timeout: "timeout",
      network: "network",
    } as const
    for (const [error, expected] of Object.entries(kinds)) {
      const { api } = setup(async () => ({
        status: "error",
        error: error as keyof typeof kinds,
      }))
      await expect(api.fetch("https://a.test")).rejects.toEqual(code(expected))
    }
    const broken = setup(() => Promise.reject(new Error("raw ipc text")))
    await expect(broken.api.fetch("https://a.test")).rejects.toEqual(code("network"))
    await expect(broken.api.fetch("https://a.test", { timeoutMs: -1 })).rejects.toEqual(
      code("invalidArgument"),
    )
  })

  it("stops at once when the plugin asks or is turned off", async () => {
    const { api, transport, lifetime } = setup(() => new Promise(() => {}))
    const controller = new AbortController()
    const first = api.fetch("https://a.test", { signal: controller.signal })
    const second = api.fetch("https://a.test")
    await vi.waitFor(() => expect(transport.request).toHaveBeenCalledTimes(2))
    controller.abort()
    await expect(first).rejects.toEqual(code("cancelled"))
    expect(transport.cancel).toHaveBeenCalledWith(transport.request.mock.calls[0][0].id)
    lifetime.abort()
    await expect(second).rejects.toEqual(code("cancelled"))
    await expect(api.fetch("https://a.test")).rejects.toEqual(code("cancelled"))
    expect(transport.request).toHaveBeenCalledTimes(2)
  })

  it("is unavailable without the app", async () => {
    const api = createPluginNetworkApi({ transport: null, lifetime: new AbortController().signal })
    await expect(api.fetch("https://a.test")).rejects.toEqual(code("unavailable"))
  })
})

describe("api.secrets", () => {
  it("uses the plugin's own entries and hides what the system said", async () => {
    const store = {
      get: vi.fn<PluginSecretStore["get"]>(async () => ({ status: "ok", data: "key" })),
      set: vi.fn<PluginSecretStore["set"]>(async () => ({
        status: "error",
        error: "invalidSecret",
      })),
      remove: vi.fn<PluginSecretStore["remove"]>(() => Promise.reject(new Error("raw text"))),
    }
    const lifetime = new AbortController()
    const api = createPluginSecretsApi({ moduleId: "me.voice", store, lifetime: lifetime.signal })
    await expect(api.get("token")).resolves.toBe("key")
    expect(store.get).toHaveBeenCalledWith("me.voice", "token")
    await expect(api.set("token", "")).rejects.toEqual(code("invalidArgument"))
    const failure = await api.remove("token").catch((error: unknown) => error)
    expect(failure).toEqual(code("failed"))
    expect(String(failure)).not.toContain("raw text")
    lifetime.abort()
    await expect(api.get("token")).rejects.toEqual(code("cancelled"))
  })
})
