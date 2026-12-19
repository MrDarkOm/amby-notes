import { readdirSync, readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"
import { MODULE_REGISTRY } from "@/components/workspace/modules"
import { BUILTIN_MODULE_IDS, toCanonicalModuleId } from "../types"
import { INSTALLED_MODULE_EXECUTION_ENABLED } from "../host/execution-policy"
import {
  OFFICIAL_ED25519_KEY_ID,
  OFFICIAL_ED25519_PUBLIC_KEY_HEX,
  OFFICIAL_TRUST_ANCHOR,
  PLUGIN_API_VERSION,
  isProvisionedPublicKey,
  validateSignature,
  verifyEd25519Signature,
} from "./validator"
import { TEST_TRUST_ANCHOR, signWithTestKey } from "./test-signing"

// MOD-01: the private half of `amby-official-2026` leaked; only its public half is kept here,
// to prove the key is trusted nowhere.
const REVOKED_PUBLIC_KEY_HEX = "540caa0bdc9a519b774ad2ee4fb3e2278d149ee0ecfaa0d54ba75e6ad66c9dda"
const REVOKED_KEY_ID = "amby-official-2026"

// The production files of the Rust package manager module, without its tests.
const rustDir = resolve(__dirname, "../../../../src-tauri/src/package_manager")
const rustSource = readdirSync(rustDir)
  .filter((file) => file.endsWith(".rs") && file !== "tests.rs")
  .sort()
  .map((file) => readFileSync(resolve(rustDir, file), "utf8"))
  .join("\n")

function rustConstant(name: string): string {
  const match = new RegExp(`pub const ${name}: &str =\\s*"([^"]*)"`).exec(rustSource)
  if (!match) throw new Error(`${name} not found in package_manager/`)
  return match[1]!
}

describe("MOD-01: official signing key trust", () => {
  it("keeps the TypeScript and Rust trust anchors identical", () => {
    expect(rustConstant("OFFICIAL_ED25519_KEY_ID")).toBe(OFFICIAL_ED25519_KEY_ID)
    expect(rustConstant("OFFICIAL_ED25519_PUBLIC_KEY_HEX")).toBe(OFFICIAL_ED25519_PUBLIC_KEY_HEX)
  })

  it("does not trust the revoked key anywhere", () => {
    expect(OFFICIAL_ED25519_KEY_ID).not.toBe(REVOKED_KEY_ID)
    expect(OFFICIAL_ED25519_PUBLIC_KEY_HEX).not.toBe(REVOKED_PUBLIC_KEY_HEX)
    expect(rustConstant("OFFICIAL_ED25519_PUBLIC_KEY_HEX")).not.toBe(REVOKED_PUBLIC_KEY_HEX)
  })

  it("does not trust the test key in production", async () => {
    expect(OFFICIAL_ED25519_PUBLIC_KEY_HEX).not.toBe(TEST_TRUST_ANCHOR.publicKeyHex)
    const manifest = await signWithTestKey(
      {
        formatVersion: 1,
        id: "test.pkg",
        name: "Test",
        version: "1.0.0",
        publisher: "Amby",
        kind: "official",
        minAppVersion: "0.1.4",
        entry: "index.js",
        permissions: [],
        checksums: {},
      },
      OFFICIAL_ED25519_KEY_ID,
    )
    expect(await validateSignature(manifest, OFFICIAL_TRUST_ANCHOR)).toBe(false)
  })

  it("never verifies against the all-zero placeholder key", async () => {
    const zero = "0".repeat(64)
    expect(isProvisionedPublicKey(zero)).toBe(false)
    const sig = `ed25519:${"0".repeat(128)}`
    expect(await verifyEd25519Signature(zero, new Uint8Array([1]), sig)).toBe(false)
  })

  it("keeps third-party packages and installed-module execution off until the key is provisioned", () => {
    if (isProvisionedPublicKey(OFFICIAL_ED25519_PUBLIC_KEY_HEX)) return
    expect(INSTALLED_MODULE_EXECUTION_ENABLED).toBe(false)
    expect(rustSource).toMatch(/THIRD_PARTY_PACKAGES_ENABLED: bool = false;/)
  })

  it("keeps TypeScript and Rust built-in module ID lists aligned with MODULE_REGISTRY", () => {
    const match = /pub const BUILTIN_MODULE_IDS:\s*&\[&str\]\s*=\s*&\[([\s\S]*?)\];/.exec(
      rustSource,
    )
    expect(match, "BUILTIN_MODULE_IDS not found in package_manager/").not.toBeNull()
    const rustIds = [...match![1]!.matchAll(/"([^"]+)"/g)].map((m) => m[1]!)

    const registryBuiltins = MODULE_REGISTRY.filter((m) => !m.plugin).map((m) =>
      toCanonicalModuleId(m.id),
    )
    expect([...BUILTIN_MODULE_IDS].sort()).toEqual([...registryBuiltins].sort())
    for (const id of registryBuiltins) {
      expect(rustIds, `missing built-in module ${id} in Rust BUILTIN_MODULE_IDS`).toContain(id)
    }
    expect(rustIds).toContain("amby.sync")
    for (const plugin of MODULE_REGISTRY.filter((m) => m.plugin)) {
      const canonical = toCanonicalModuleId(plugin.id)
      expect(BUILTIN_MODULE_IDS).not.toContain(canonical)
      expect(rustIds).not.toContain(canonical)
    }
  })

  it("keeps TypeScript and Rust PLUGIN_API_VERSION aligned", () => {
    const match = /pub const PLUGIN_API_VERSION:\s*u32\s*=\s*(\d+);/.exec(rustSource)
    expect(match, "PLUGIN_API_VERSION not found in package_manager/").not.toBeNull()
    expect(Number(match![1])).toBe(PLUGIN_API_VERSION)
    expect(PLUGIN_API_VERSION).toBe(1)
  })
})
