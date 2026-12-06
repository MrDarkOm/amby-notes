import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  BUILTIN_MODULE_IDS,
  compareSemver,
  getCatalogModule,
  getModuleUsage,
  installPackage,
  loadGlobalModulesRegistry,
  loadModuleCatalog,
  MODULE_CATALOG_FILE,
  OFFICIAL_PLUGIN_CATALOG,
  rollbackModule,
  saveModuleCatalog,
  sha256Hex,
  stagePackage,
  uninstallModule,
  validateApiCompatibility,
  validateChecksums,
  validateDependencies,
  validateManifest,
  validatePathConfinement,
  validateSignature,
  type PackageManifest,
} from "../index"
import packageJson from "../../../../package.json"
import { TEST_TRUST_ANCHOR, signWithTestKey } from "./test-signing"
import * as validator from "./validator"

// Official packages in these tests are signed with an ephemeral test key, which the
// production trust list rejects; the installer is pointed at that key here only.
vi.mock("./validator", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./validator")>()
  const { TEST_TRUST_ANCHOR: anchor } = await import("./test-signing")
  return {
    ...actual,
    validateSignature: (manifest: PackageManifest, trust = anchor) =>
      actual.validateSignature(manifest, trust),
  }
})

describe("MOD-04: Package Manager", () => {
  const store = new Map<string, string>()

  beforeEach(() => {
    store.clear()
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, String(v)),
      removeItem: (k: string) => store.delete(k),
      clear: () => store.clear(),
      get length() {
        return store.size
      },
      key: (i: number) => Array.from(store.keys())[i] ?? null,
    })
  })
  const validEntry = "index.js"
  const validContent = "console.log('test module');"

  async function createValidManifest(
    overrides: Partial<PackageManifest> = {},
  ): Promise<PackageManifest> {
    const hash = await sha256Hex(validContent)
    const base: Omit<PackageManifest, "signature"> = {
      formatVersion: 1,
      id: "test.pkg",
      name: "Test Package",
      version: "1.0.0",
      publisher: "Amby",
      kind: "official",
      apiVersion: 1,
      minAppVersion: "0.1.4",
      entry: validEntry,
      permissions: ["vault.read"],
      checksums: {
        [validEntry]: hash,
      },
      ...overrides,
    }
    return signWithTestKey(base)
  }

  it("validates manifest structure correctly", async () => {
    const manifest = await createValidManifest()
    const validResult = validateManifest(manifest)
    expect(validResult.valid).toBe(true)

    const invalidResult = validateManifest({ id: "invalid-version", formatVersion: 99 })
    expect(invalidResult.valid).toBe(false)
    expect(invalidResult.error).toContain("Unsupported package formatVersion")
  })

  it("blocks path traversal and absolute paths", () => {
    expect(validatePathConfinement(["index.js", "assets/logo.png"]).safe).toBe(true)
    expect(validatePathConfinement(["../secret.txt"]).safe).toBe(false)
    expect(validatePathConfinement(["/etc/passwd"]).safe).toBe(false)
    expect(validatePathConfinement(["C:\\Windows\\System32"]).safe).toBe(false)
  })

  it("validates file checksums and detects tampering", async () => {
    const manifest = await createValidManifest()
    const validFiles = { [validEntry]: validContent }
    const validCheck = await validateChecksums(validFiles, manifest.checksums)
    expect(validCheck.valid).toBe(true)

    const tamperedFiles = { [validEntry]: "console.log('tampered');" }
    const tamperedCheck = await validateChecksums(tamperedFiles, manifest.checksums)
    expect(tamperedCheck.valid).toBe(false)
    expect(tamperedCheck.mismatchedFile).toBe(validEntry)
  })

  it("validates official signatures and strictly rejects fake signatures", async () => {
    const manifest = await createValidManifest()
    expect(await validateSignature(manifest)).toBe(true)
    // The production trust list does not contain the test key.
    expect(await validator.validateSignature(manifest, validator.OFFICIAL_TRUST_ANCHOR)).toBe(false)
    expect(TEST_TRUST_ANCHOR.publicKeyHex).not.toBe(validator.OFFICIAL_ED25519_PUBLIC_KEY_HEX)

    // Strictly rejects fake "ed25519:anything" strings
    const fakeSigManifest = {
      ...manifest,
      signature: { keyId: TEST_TRUST_ANCHOR.keyId, sig: "ed25519:anything" },
    }
    expect(await validateSignature(fakeSigManifest)).toBe(false)

    // Rejects forged signature
    const forgedSigManifest = {
      ...manifest,
      signature: {
        keyId: TEST_TRUST_ANCHOR.keyId,
        sig: `ed25519:${"0".repeat(128)}`,
      },
    }
    expect(await validateSignature(forgedSigManifest)).toBe(false)

    // Rejects untrusted keyId
    const badKeyManifest = {
      ...manifest,
      signature: { keyId: "untrusted-key", sig: manifest.signature.sig },
    }
    expect(await validateSignature(badKeyManifest)).toBe(false)
  })

  it("checks API compatibility with semver", async () => {
    const manifest = await createValidManifest()
    expect(validateApiCompatibility(manifest, "0.1.5").compatible).toBe(true)
    expect(validateApiCompatibility(manifest, "0.1.0").compatible).toBe(false)

    expect(compareSemver("1.0.0", "1.0.0")).toBe(0)
    expect(compareSemver("1.2.0", "1.1.0")).toBe(1)
    expect(compareSemver("0.1.0", "0.2.0")).toBe(-1)
  })

  it("checks dependencies satisfaction", async () => {
    const manifest = await createValidManifest()
    manifest.dependencies = { "amby.tags": "1.0.0" }

    const satisfied = validateDependencies(manifest, {
      "amby.tags": { activeVersion: "1.0.0" },
    })
    expect(satisfied.satisfied).toBe(true)

    const unsatisfied = validateDependencies(manifest, {})
    expect(unsatisfied.satisfied).toBe(false)
    expect(unsatisfied.missing).toContain("amby.tags@1.0.0")
  })

  it("stages and atomically installs a package", async () => {
    const manifest = await createValidManifest()
    const files = { [validEntry]: validContent }

    const installResult = await installPackage(manifest, files, "0.1.5")
    expect(installResult.success).toBe(true)
    expect(installResult.installedVersion).toBe("1.0.0")

    const registry = await loadGlobalModulesRegistry()
    expect(registry.installed["test.pkg"]).toBeDefined()
    expect(registry.installed["test.pkg"].activeVersion).toBe("1.0.0")
  })

  it("updates and rolls back to previous version", async () => {
    const manifestV1 = await createValidManifest()
    const filesV1 = { [validEntry]: validContent }
    await installPackage(manifestV1, filesV1, "0.1.5")

    const manifestV2 = await createValidManifest({ version: "2.0.0" })
    const filesV2 = { [validEntry]: validContent }

    const updateResult = await installPackage(manifestV2, filesV2, "0.1.5")
    expect(updateResult.success).toBe(true)
    expect(updateResult.installedVersion).toBe("2.0.0")
    expect(updateResult.previousVersion).toBe("1.0.0")

    const manifestV3 = await createValidManifest({ version: "3.0.0" })
    const filesV3 = { [validEntry]: validContent }
    const updateV3Result = await installPackage(manifestV3, filesV3, "0.1.5")
    expect(updateV3Result.success).toBe(true)
    expect(updateV3Result.installedVersion).toBe("3.0.0")
    expect(updateV3Result.previousVersion).toBe("2.0.0")

    // Rollback from 3.0.0 -> 2.0.0
    const rollbackResult1 = await rollbackModule("test.pkg")
    expect(rollbackResult1.success).toBe(true)
    expect(rollbackResult1.installedVersion).toBe("2.0.0")
    expect(rollbackResult1.previousVersion).toBe("3.0.0")

    // Rollback from 2.0.0 -> 1.0.0
    const rollbackResult2 = await rollbackModule("test.pkg")
    expect(rollbackResult2.success).toBe(true)
    expect(rollbackResult2.installedVersion).toBe("1.0.0")
    expect(rollbackResult2.previousVersion).toBe("2.0.0")

    const registry = await loadGlobalModulesRegistry()
    expect(registry.installed["test.pkg"].activeVersion).toBe("1.0.0")
  })

  it("uninstalls module while preserving user data", async () => {
    const manifest = await createValidManifest()
    const files = { [validEntry]: validContent }
    await installPackage(manifest, files, "0.1.5")

    const uninstallResult = await uninstallModule("test.pkg")
    expect(uninstallResult.success).toBe(true)

    const registry = await loadGlobalModulesRegistry()
    expect(registry.installed["test.pkg"]).toBeUndefined()
  })

  it("refuses to uninstall built-in modules and keeps them installed", async () => {
    const uninstallResult = await uninstallModule("amby.excalidraw")
    expect(uninstallResult.success).toBe(false)
    expect(uninstallResult.errorCode).toBe("UNINSTALL_FAILED")

    const reloaded = await loadGlobalModulesRegistry()
    expect(reloaded.installed["amby.excalidraw"]?.source).toBe("builtin")
    expect(reloaded.uninstalled).not.toContain("amby.excalidraw")

    const { isModuleInstalled } = await import("../global-registry")
    expect(await isModuleInstalled("amby.excalidraw")).toBe(true)
  })

  it("refuses to stage a package whose id is a built-in module id", async () => {
    const files = { [validEntry]: validContent }
    for (const builtinId of [...BUILTIN_MODULE_IDS, "amby.sync", "tags", "canvas"]) {
      const manifest = await createValidManifest({ id: builtinId })
      const staged = await stagePackage(manifest, files)
      expect(staged.staged, `expected ${builtinId} staging to be refused`).toBeNull()
      expect(staged.errorCode).toBe("STAGING_FAILED")
    }
  })

  it("loads official plugin catalog with plugins only (no built-in modules)", async () => {
    const catalog = await loadModuleCatalog()
    expect(Object.keys(catalog.modules)).toEqual(["amby.creative"])
    expect(Object.keys(OFFICIAL_PLUGIN_CATALOG.modules)).toEqual(["amby.creative"])
    for (const builtinId of BUILTIN_MODULE_IDS) {
      expect(catalog.modules[builtinId]).toBeUndefined()
      expect(await getCatalogModule(builtinId)).toBeNull()
    }
  })

  it("reads a legacy module-catalog.json containing old module entries without error and ignores them", async () => {
    // Case 1: old catalog revision with legacy built-in module entries
    localStorage.setItem(
      `amby:global:${MODULE_CATALOG_FILE}`,
      JSON.stringify({
        catalogRevision: "2026-09-20",
        lastUpdated: "2026-09-20T00:00:00.000Z",
        modules: {
          "amby.tags": { id: "amby.tags", name: "Tags", latestVersion: "1.0.0", versions: {} },
          "amby.canvas": {
            id: "amby.canvas",
            name: "Canvas",
            latestVersion: "1.0.0",
            versions: {},
          },
        },
      }),
    )

    const rewritten = await loadModuleCatalog()
    expect(Object.keys(rewritten.modules)).toEqual(["amby.creative"])

    // Case 2: current revision that still contains stray built-in module entries
    await saveModuleCatalog({
      catalogRevision: rewritten.catalogRevision,
      lastUpdated: rewritten.lastUpdated,
      modules: {
        ...rewritten.modules,
        "amby.excalidraw": {
          ...OFFICIAL_PLUGIN_CATALOG.modules["amby.creative"],
          id: "amby.excalidraw",
          name: "Excalidraw",
        },
      },
    })

    const filtered = await loadModuleCatalog()
    expect(filtered.modules["amby.excalidraw"]).toBeUndefined()
    expect(filtered.modules["amby.creative"]).toBeDefined()
  })

  it("reports module usage across workspaces", async () => {
    const workspaces = [
      { path: "/vault/a", enabledModules: ["amby.tags", "amby.favorites"] },
      { path: "/vault/b", enabledModules: ["amby.databases"] },
    ]
    const usage = await getModuleUsage("amby.tags", workspaces)
    expect(usage.moduleId).toBe("amby.tags")
    expect(usage.enabledInWorkspaces).toEqual(["/vault/a"])
  })

  it("installs module from an allow-listed GitHub release URL and rejects arbitrary URLs", async () => {
    const manifest = await createValidManifest({ id: "remote.pkg", version: "1.0.0" })
    const files = { [validEntry]: validContent }
    const pkg = { manifest, files }

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => pkg,
    })
    vi.stubGlobal("fetch", fetchMock)

    const { installFromRemoteUrl } = await import("../index")

    const rejected = await installFromRemoteUrl("https://example.com/remote.pkg.json", "0.1.5")
    expect(rejected.success).toBe(false)
    expect(rejected.errorCode).toBe("STAGING_FAILED")
    expect(fetchMock).not.toHaveBeenCalled()

    const result = await installFromRemoteUrl(
      "https://github.com/MrDarkOm/AmbyNotes-RemotePkg/releases/download/1.0.0/remote.pkg-1.0.0.amby-pkg",
      "0.1.5",
    )
    expect(result.success).toBe(true)
    expect(result.moduleId).toBe("remote.pkg")

    const registry = await loadGlobalModulesRegistry()
    expect(registry.installed["remote.pkg"]).toBeDefined()
  })

  it("validates actual built plugin packages from dist-plugins end-to-end", async () => {
    const fs = await import("node:fs")
    const path = await import("node:path")
    const distDir = path.resolve(__dirname, "../../../../dist-plugins")
    if (!fs.existsSync(distDir)) return

    const pkgName = `amby.creative-${packageJson.version}.amby-pkg`
    const file = path.join(distDir, pkgName)
    if (!fs.existsSync(file)) return

    const raw = JSON.parse(fs.readFileSync(file, "utf8"))
    const validM = validateManifest(raw.manifest)
    expect(validM.valid).toBe(true)

    const validC = await validateChecksums(raw.files, raw.manifest.checksums)
    expect(validC.valid).toBe(true)

    if (validator.isProvisionedPublicKey(validator.OFFICIAL_ED25519_PUBLIC_KEY_HEX)) {
      const validS = await validator.validateSignature(
        raw.manifest,
        validator.OFFICIAL_TRUST_ANCHOR,
      )
      expect(validS).toBe(true)
    }
  })
})
