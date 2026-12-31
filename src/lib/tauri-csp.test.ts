import { describe, expect, it } from "vitest"
import config from "../../src-tauri/tauri.conf.json"

function directives(policy: string): Map<string, string[]> {
  return new Map(
    policy
      .split(";")
      .map((part) => part.trim().split(/\s+/u))
      .filter((parts) => parts[0])
      .map(([name, ...sources]) => [name, sources]),
  )
}

describe("content security policy", () => {
  const policy = directives(config.app.security.csp)

  // Audio and video in notes are played from the vault through the asset protocol. They
  // need no directive of their own: `media-src` falls back to `default-src`, and that must
  // stay limited to the app itself and the local file protocol. A note can never make the
  // webview load a remote picture or media file, frame a page or load a plug-in.
  it("lets media come only from the app and the local asset protocol", () => {
    expect(policy.has("media-src")).toBe(false)
    expect([...(policy.get("default-src") ?? [])].sort()).toEqual(
      ["'self'", "asset:", "http://asset.localhost", "https://asset.localhost"].sort(),
    )
  })

  it("allows local images on Windows and Unix without allowing arbitrary HTTP images", () => {
    expect([...(policy.get("img-src") ?? [])].sort()).toEqual(
      [
        "'self'",
        "asset:",
        "http://asset.localhost",
        "https://asset.localhost",
        "data:",
        "blob:",
      ].sort(),
    )
  })

  // Plugins are trusted with the network, and the libraries they bundle call `fetch`, open web
  // sockets and load fonts by themselves. Plain HTTP is for programs on this computer only.
  it("lets code of plugins reach the web, and plain HTTP only on this computer", () => {
    expect(policy.get("connect-src")).toEqual([
      "'self'",
      "https:",
      "wss:",
      "http://localhost:*",
      "http://127.0.0.1:*",
      "ws://localhost:*",
      "ws://127.0.0.1:*",
    ])
    expect(policy.get("font-src")).toEqual(["'self'", "data:", "https:"])
  })

  it("allows no frames or plug-ins, and only self + blob scripts", () => {
    for (const name of ["frame-src", "child-src", "object-src"])
      expect(policy.has(name)).toBe(false)
    expect(policy.get("script-src")).toEqual(["'self'", "blob:"])
    expect(policy.get("script-src")).not.toContain("'unsafe-eval'")
    expect(policy.get("script-src")).not.toContain("'unsafe-inline'")
  })
})
