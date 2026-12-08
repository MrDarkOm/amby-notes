import { afterEach, describe, expect, it, vi } from "vitest"
import { signWithTestKey, TEST_TRUST_ANCHOR } from "./test-signing"
import type { PackageManifest } from "./types"
import { validateSignature } from "./validator"

const unsigned = {
  formatVersion: 1,
  id: "amby.creative",
  name: "Creative Studio",
  version: "0.1.10",
  publisher: "Amby",
  kind: "official",
  apiVersion: 1,
  minAppVersion: "0.1.10-beta.2",
  entry: "index.js",
  style: "styles.css",
  permissions: ["ui-panel"],
  checksums: { "index.js": "a".repeat(64), "styles.css": "b".repeat(64) },
} as unknown as Omit<PackageManifest, "signature">

describe("official signature check in the app's webview", () => {
  afterEach(() => vi.unstubAllGlobals())

  it("verifies without Node's Buffer, which the webview does not have", async () => {
    const signed = await signWithTestKey(unsigned)
    vi.stubGlobal("Buffer", undefined)
    expect(await validateSignature(signed, TEST_TRUST_ANCHOR)).toBe(true)
  })
})
