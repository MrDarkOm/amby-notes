import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"
import {
  OFFICIAL_ED25519_KEY_ID,
  OFFICIAL_TRUST_ANCHOR,
  sha256Hex,
} from "../package-manager/validator"
import { TEST_TRUST_ANCHOR, signWithTestKey } from "../package-manager/test-signing"
import type { PackageManifest } from "../package-manager/types"
import { moduleHost } from "./module-host"
import {
  INSTALLED_MODULE_EXECUTION_ENABLED,
  TRUSTED_OFFICIAL_RENDERER_MODULES,
  canExecuteInstalledModules,
  evaluateTrustedOfficialPackageExecution,
  isTrustedOfficialRendererModule,
} from "./execution-policy"

const VALID_ENTRY = "export default { manifest: { id: 'amby.creative' }, activate() {} };"

async function makeSignedCreative(overrides: Partial<Omit<PackageManifest, "signature">> = {}) {
  const files: Record<string, string> = { "index.js": VALID_ENTRY }
  const manifest = await signWithTestKey({
    formatVersion: 1,
    id: "amby.creative",
    name: "Creative Studio",
    version: "0.1.10",
    publisher: "Amby",
    kind: "official",
    minAppVersion: "0.1.10",
    maxAppVersion: "0.1.10",
    entry: "index.js",
    permissions: ["vault.read", "vault.write"],
    checksums: { "index.js": await sha256Hex(VALID_ENTRY) },
    ...overrides,
  })
  return { manifest, files }
}

describe("installed module execution policy", () => {
  it("keeps third-party module execution disabled until isolation is verified", async () => {
    expect(INSTALLED_MODULE_EXECUTION_ENABLED).toBe(false)
    expect(canExecuteInstalledModules()).toBe(false)
    // An installed package is never imported into the privileged renderer.
    await expect(moduleHost.loadInstalledModule("example.community-plugin")).resolves.toBeNull()
  })

  it("pins the trusted official allow-list to amby.creative in sync with Rust", () => {
    expect(TRUSTED_OFFICIAL_RENDERER_MODULES).toEqual(["amby.creative"])
    expect(isTrustedOfficialRendererModule("amby.creative")).toBe(true)
    expect(isTrustedOfficialRendererModule("creative")).toBe(true)
    expect(isTrustedOfficialRendererModule("amby.tags")).toBe(false)
    expect(isTrustedOfficialRendererModule("example.community-plugin")).toBe(false)

    const rustSource = readFileSync(
      resolve(__dirname, "../../../../src-tauri/src/package_manager.rs"),
      "utf8",
    )
    expect(rustSource).toMatch(
      /pub const TRUSTED_OFFICIAL_RENDERER_MODULES: &\[&str\] = &\["amby\.creative"\];/,
    )
  })

  it("allows an allow-listed official package that passes all checks", async () => {
    const { manifest, files } = await makeSignedCreative()
    const decision = await evaluateTrustedOfficialPackageExecution(
      {
        moduleId: "amby.creative",
        manifest,
        files,
        currentAppVersion: "0.1.10",
      },
      TEST_TRUST_ANCHOR,
    )
    expect(decision).toEqual({ allowed: true, manifest })
  })

  it("refuses a non-allowlisted official module even with a valid signature", async () => {
    const { manifest, files } = await makeSignedCreative({ id: "amby.tags" })
    const decision = await evaluateTrustedOfficialPackageExecution(
      {
        moduleId: "amby.tags",
        manifest,
        files,
        currentAppVersion: "0.1.10",
      },
      TEST_TRUST_ANCHOR,
    )
    expect(decision).toEqual({ allowed: false, reason: "not_allowlisted" })
  })

  it("refuses when the requested module id differs from the manifest id", async () => {
    const { manifest, files } = await makeSignedCreative({ id: "amby.tags" })
    const decision = await evaluateTrustedOfficialPackageExecution(
      {
        moduleId: "amby.creative",
        manifest,
        files,
        currentAppVersion: "0.1.10",
      },
      TEST_TRUST_ANCHOR,
    )
    expect(decision).toEqual({ allowed: false, reason: "not_allowlisted" })
  })

  it("refuses a community package even if its id is amby.creative", async () => {
    const { manifest, files } = await makeSignedCreative({ kind: "community" })
    const decision = await evaluateTrustedOfficialPackageExecution(
      {
        moduleId: "amby.creative",
        manifest,
        files,
        currentAppVersion: "0.1.10",
      },
      TEST_TRUST_ANCHOR,
    )
    expect(decision).toEqual({ allowed: false, reason: "not_official" })
  })

  it("refuses a malformed manifest", async () => {
    const decision = await evaluateTrustedOfficialPackageExecution(
      {
        moduleId: "amby.creative",
        manifest: { id: "amby.creative", formatVersion: 99 },
        files: { "index.js": VALID_ENTRY },
        currentAppVersion: "0.1.10",
      },
      TEST_TRUST_ANCHOR,
    )
    expect(decision).toEqual({ allowed: false, reason: "invalid_manifest" })
  })

  it("refuses when the running app version is outside minAppVersion..maxAppVersion", async () => {
    const { manifest, files } = await makeSignedCreative({
      minAppVersion: "0.1.10",
      maxAppVersion: "0.1.10",
    })
    for (const appVersion of ["0.1.9", "0.1.11", "0.2.0"]) {
      const decision = await evaluateTrustedOfficialPackageExecution(
        {
          moduleId: "amby.creative",
          manifest,
          files,
          currentAppVersion: appVersion,
        },
        TEST_TRUST_ANCHOR,
      )
      expect(decision).toEqual({ allowed: false, reason: "incompatible_app_version" })
    }
  })

  it("refuses a package signed with an untrusted, forged, or test key against production trust", async () => {
    const { manifest, files } = await makeSignedCreative()
    // Signed with ephemeral test key: must fail against OFFICIAL_TRUST_ANCHOR
    const prodDecision = await evaluateTrustedOfficialPackageExecution(
      {
        moduleId: "amby.creative",
        manifest,
        files,
        currentAppVersion: "0.1.10",
      },
      OFFICIAL_TRUST_ANCHOR,
    )
    expect(prodDecision).toEqual({ allowed: false, reason: "invalid_signature" })

    // Forged signature with official key id
    const forged: PackageManifest = {
      ...manifest,
      signature: { keyId: OFFICIAL_ED25519_KEY_ID, sig: `ed25519:${"0".repeat(128)}` },
    }
    const forgedDecision = await evaluateTrustedOfficialPackageExecution(
      {
        moduleId: "amby.creative",
        manifest: forged,
        files,
        currentAppVersion: "0.1.10",
      },
      OFFICIAL_TRUST_ANCHOR,
    )
    expect(forgedDecision).toEqual({ allowed: false, reason: "invalid_signature" })
  })

  it("refuses when entry file content does not match the signed checksum", async () => {
    const { manifest } = await makeSignedCreative()
    const decision = await evaluateTrustedOfficialPackageExecution(
      {
        moduleId: "amby.creative",
        manifest,
        files: { "index.js": "export default { tampered: true }" },
        currentAppVersion: "0.1.10",
      },
      TEST_TRUST_ANCHOR,
    )
    expect(decision).toEqual({ allowed: false, reason: "checksum_mismatch" })
  })

  it("refuses extra undeclared files or missing entry files", async () => {
    const { manifest, files } = await makeSignedCreative()
    const extraDecision = await evaluateTrustedOfficialPackageExecution(
      {
        moduleId: "amby.creative",
        manifest,
        files: { ...files, "extra.js": "evil()" },
        currentAppVersion: "0.1.10",
      },
      TEST_TRUST_ANCHOR,
    )
    expect(extraDecision).toEqual({ allowed: false, reason: "checksum_mismatch" })

    const missingDecision = await evaluateTrustedOfficialPackageExecution(
      {
        moduleId: "amby.creative",
        manifest,
        files: {},
        currentAppVersion: "0.1.10",
      },
      TEST_TRUST_ANCHOR,
    )
    expect(missingDecision).toEqual({ allowed: false, reason: "missing_entry" })
  })

  it("refuses path traversal in entry or files", async () => {
    const { manifest } = await makeSignedCreative({ entry: "../escape.js" })
    const decision = await evaluateTrustedOfficialPackageExecution(
      {
        moduleId: "amby.creative",
        manifest,
        files: { "../escape.js": VALID_ENTRY },
        currentAppVersion: "0.1.10",
      },
      TEST_TRUST_ANCHOR,
    )
    expect(decision).toEqual({ allowed: false, reason: "invalid_paths" })
  })

  it("accepts a version range (including open maxAppVersion) when apiVersion is supported", async () => {
    const { manifest, files } = await makeSignedCreative({
      apiVersion: 1,
      minAppVersion: "0.1.8",
      maxAppVersion: undefined,
    })
    const decision = await evaluateTrustedOfficialPackageExecution(
      {
        moduleId: "amby.creative",
        manifest,
        files,
        currentAppVersion: "0.1.10",
      },
      TEST_TRUST_ANCHOR,
    )
    expect(decision).toEqual({ allowed: true, manifest })

    const bounded = await makeSignedCreative({
      apiVersion: 1,
      minAppVersion: "0.1.8",
      maxAppVersion: "0.1.12",
    })
    expect(
      await evaluateTrustedOfficialPackageExecution(
        {
          moduleId: "amby.creative",
          manifest: bounded.manifest,
          files: bounded.files,
          currentAppVersion: "0.1.10",
        },
        TEST_TRUST_ANCHOR,
      ),
    ).toEqual({ allowed: true, manifest: bounded.manifest })
  })

  it("refuses unsupported apiVersion even when app version is in range", async () => {
    const { manifest, files } = await makeSignedCreative({
      apiVersion: 2,
      minAppVersion: "0.1.10",
      maxAppVersion: "0.1.10",
    })
    const decision = await evaluateTrustedOfficialPackageExecution(
      {
        moduleId: "amby.creative",
        manifest,
        files,
        currentAppVersion: "0.1.10",
      },
      TEST_TRUST_ANCHOR,
    )
    expect(decision).toEqual({ allowed: false, reason: "incompatible_app_version" })
  })

  it("treats packages missing apiVersion as exact-pin legacy only", async () => {
    const exactLegacy = await makeSignedCreative({
      apiVersion: undefined,
      minAppVersion: "0.1.10",
      maxAppVersion: "0.1.10",
    })
    expect(
      await evaluateTrustedOfficialPackageExecution(
        {
          moduleId: "amby.creative",
          manifest: exactLegacy.manifest,
          files: exactLegacy.files,
          currentAppVersion: "0.1.10",
        },
        TEST_TRUST_ANCHOR,
      ),
    ).toEqual({ allowed: true, manifest: exactLegacy.manifest })

    const openLegacy = await makeSignedCreative({
      apiVersion: undefined,
      minAppVersion: "0.1.8",
      maxAppVersion: undefined,
    })
    expect(
      await evaluateTrustedOfficialPackageExecution(
        {
          moduleId: "amby.creative",
          manifest: openLegacy.manifest,
          files: openLegacy.files,
          currentAppVersion: "0.1.10",
        },
        TEST_TRUST_ANCHOR,
      ),
    ).toEqual({ allowed: false, reason: "incompatible_app_version" })

    const rangeLegacy = await makeSignedCreative({
      apiVersion: undefined,
      minAppVersion: "0.1.8",
      maxAppVersion: "0.1.12",
    })
    expect(
      await evaluateTrustedOfficialPackageExecution(
        {
          moduleId: "amby.creative",
          manifest: rangeLegacy.manifest,
          files: rangeLegacy.files,
          currentAppVersion: "0.1.10",
        },
        TEST_TRUST_ANCHOR,
      ),
    ).toEqual({ allowed: false, reason: "incompatible_app_version" })
  })
})
