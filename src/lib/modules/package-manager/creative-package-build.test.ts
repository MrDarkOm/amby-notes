import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import ts from "typescript"
import { afterEach, describe, expect, it } from "vitest"
import { pathToFileURL } from "node:url"
import packageJson from "../../../../package.json"
import i18n from "@/lib/i18n"
import { SHARED_MODULES, installSharedModulesRegistry } from "../host/shared-modules"
import { ModuleHost } from "../host/module-host"
import { QuarantineManager, SafeModeState } from "../host/safe-mode"
import type { ModuleDefinition } from "../host/sdk"
import { DATABASES_MODULE_DEFINITION } from "@/components/workspace/database/database-module"
import { OFFICIAL_PLUGIN_CATALOG, catalogDownloadUrl } from "./catalog"
import {
  OFFICIAL_TRUST_ANCHOR,
  validateApiCompatibility,
  validateChecksums,
  validateManifest,
  validateSignature,
} from "./validator"

interface BuiltCreativePackage {
  filename: string
  packagePath: string
  downloadSize: number
  installedSize: number
  sha256: string
}

const SCRIPTS_DIR = path.resolve(import.meta.dirname, "../../../../scripts")

async function loadBuildHelpers() {
  const builder = (await import(
    /* @vite-ignore */ pathToFileURL(path.join(SCRIPTS_DIR, "build-creative-package.mjs")).href
  )) as {
    buildCreativePackage: (opts: Record<string, unknown>) => Promise<BuiltCreativePackage>
    verifyBuiltPackage: (
      pkgPath: string,
      opts?: Record<string, unknown>,
    ) => Promise<{ id: string; version: string }>
  }
  const pluginsBuilder = (await import(
    /* @vite-ignore */ pathToFileURL(path.join(SCRIPTS_DIR, "build-plugins.mjs")).href
  )) as {
    buildPlugins: (opts: Record<string, unknown>) => Promise<{
      catalog: { packages: Record<string, unknown> }
      catalogPath: string
      built: BuiltCreativePackage[]
    }>
  }
  const keygen = (await import(
    /* @vite-ignore */ pathToFileURL(path.join(SCRIPTS_DIR, "module-signing-key.mjs")).href
  )) as {
    generateKeyPair: () => { privateKeyHex: string; publicKeyHex: string }
  }
  return { ...builder, ...pluginsBuilder, ...keygen }
}

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

describe("Creative Workshop package build", () => {
  it("builds a signed official package with valid manifest, checksums, signature, and no bare imports", async () => {
    const { buildCreativePackage, verifyBuiltPackage, generateKeyPair } = await loadBuildHelpers()
    const outDir = mkdtempSync(path.join(tmpdir(), "amby-creative-pkg-"))
    tempDirs.push(outDir)

    // Ephemeral test key only — never touches the official key.
    const { privateKeyHex, publicKeyHex } = generateKeyPair()
    const keyId = "amby-test-ephemeral-build"

    const built = await buildCreativePackage({
      outDir,
      signingKeyHex: privateKeyHex,
      keyId,
      expectedPublicKeyHex: publicKeyHex,
      appVersion: packageJson.version,
    })

    expect(built.filename).toBe(`amby.creative-${packageJson.version}.amby-pkg`)
    expect(built.downloadSize).toBeGreaterThan(0)
    expect(built.installedSize).toBeGreaterThan(0)

    const raw = JSON.parse(readFileSync(built.packagePath, "utf8")) as {
      formatVersion: number
      manifest: unknown
      files: Record<string, string>
    }
    expect(raw.formatVersion).toBe(1)

    const manifestResult = validateManifest(raw.manifest)
    expect(manifestResult.valid).toBe(true)
    const manifest = manifestResult.manifest!
    expect(manifest.id).toBe("amby.creative")
    expect(manifest.kind).toBe("official")
    expect(manifest.publisher).toBe("Amby")
    expect(manifest.apiVersion).toBe(1)
    expect(manifest.version).toBe(packageJson.version)
    expect(manifest.minAppVersion).toBe(packageJson.version)
    expect(manifest.maxAppVersion).toBeUndefined()
    expect(manifest.entry).toBe("index.js")

    const repoManifest = JSON.parse(readFileSync(path.join(outDir, "manifest.json"), "utf8")) as {
      id: string
      name: string
      version: string
      minAppVersion: string
      maxAppVersion?: string
      apiVersion: number
      author: string
      description: string
    }
    expect(repoManifest).toMatchObject({
      id: "amby.creative",
      version: packageJson.version,
      minAppVersion: packageJson.version,
      apiVersion: 1,
      author: "Amby",
    })
    expect(repoManifest.maxAppVersion).toBeUndefined()
    expect(repoManifest.description.length).toBeGreaterThan(0)

    const versionsJson = JSON.parse(
      readFileSync(path.join(outDir, "versions.json"), "utf8"),
    ) as Record<string, string>
    expect(versionsJson).toEqual({ [packageJson.version]: packageJson.version })

    expect(validateApiCompatibility(manifest, packageJson.version).compatible).toBe(true)
    expect(validateApiCompatibility(manifest, "0.0.1").compatible).toBe(false)
    expect(validateApiCompatibility(manifest, "99.0.0").compatible).toBe(true)

    expect(await validateChecksums(raw.files, manifest.checksums)).toEqual({ valid: true })
    expect(await validateSignature(manifest, { keyId, publicKeyHex })).toBe(true)
    expect(await validateSignature(manifest, OFFICIAL_TRUST_ANCHOR)).toBe(false)

    // Verification helper used by CI release workflow accepts the package for its public key.
    await expect(
      verifyBuiltPackage(built.packagePath, {
        expectedId: "amby.creative",
        expectedAppVersion: packageJson.version,
        trustedKeyId: keyId,
        trustedPublicKeyHex: publicKeyHex,
      }),
    ).resolves.toMatchObject({ id: "amby.creative", version: packageJson.version })

    // Emitted index.js has zero remaining ESM import declarations and references only SHARED_MODULES.
    const indexJs = raw.files["index.js"]
    expect(typeof indexJs).toBe("string")
    const sf = ts.createSourceFile(
      "index.js",
      indexJs,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.JS,
    )
    const remainingImports: string[] = []
    const sharedCalls: string[] = []
    const visit = (node: ts.Node) => {
      if (ts.isImportDeclaration(node)) {
        remainingImports.push(node.getText(sf))
      } else if (
        ts.isCallExpression(node) &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === "__ambyShared" &&
        node.arguments[0] &&
        ts.isStringLiteral(node.arguments[0])
      ) {
        sharedCalls.push(node.arguments[0].text)
      }
      ts.forEachChild(node, visit)
    }
    visit(sf)
    expect(remainingImports).toEqual([])
    expect(sharedCalls.length).toBeGreaterThan(0)
    expect(new Set(sharedCalls)).toEqual(
      new Set(["@amby/plugin-api", "react", "react-dom", "react/jsx-runtime"]),
    )
    for (const id of sharedCalls) {
      expect(id in SHARED_MODULES, `missing shared module in host registry: ${id}`).toBe(true)
    }

    // Catalog download URL matches the built asset filename for the current app version.
    const entry = OFFICIAL_PLUGIN_CATALOG.modules["amby.creative"]
    expect(entry.latestVersion).toBe(packageJson.version)
    const url = catalogDownloadUrl("amby.creative", packageJson.version, entry)
    expect(url?.endsWith(`/${built.filename}`)).toBe(true)

    // Actually import the built ESM bundle against the host shared-module registry and activate it
    // through a real ModuleHost, verifying activation registers contributions and deactivation removes them.
    installSharedModulesRegistry()
    const dataUrl = `data:text/javascript;base64,${Buffer.from(indexJs, "utf8").toString("base64")}`
    const loaded = (await import(/* @vite-ignore */ dataUrl)) as {
      CREATIVE_MODULE_DEFINITION?: ModuleDefinition
      default?: ModuleDefinition
    }
    const def = loaded.CREATIVE_MODULE_DEFINITION ?? loaded.default
    expect(def).toBeDefined()
    expect(def?.manifest.id).toBe("amby.creative")
    expect(typeof def?.activate).toBe("function")
    expect(typeof def?.settings).toBe("function")

    const host = new ModuleHost({
      quarantine: new QuarantineManager(),
      safeMode: new SafeModeState(),
    })
    host.registerModule(DATABASES_MODULE_DEFINITION)
    host.registerModule(def!)

    expect(await host.activateModule("amby.databases", "/vault")).toBe(true)
    expect(await host.activateModule("amby.creative", "/vault")).toBe(true)

    expect(i18n.hasResourceBundle("ru", "amby.creative")).toBe(true)
    expect(i18n.hasResourceBundle("en", "amby.creative")).toBe(true)
    expect(i18n.t("amby.creative:panels.creative")).not.toBe("panels.creative")

    expect(host.commands.getCommand("creative")).toBeDefined()
    expect(host.panels.getPanel("creativeTree")).toBeDefined()
    expect(host.panels.getFilesViews().map((v) => v.id)).toContain("workshop")
    expect(host.panels.getCreateSections().length).toBeGreaterThan(0)
    expect(host.panels.getEmptyTabSections().length).toBeGreaterThan(0)
    expect(host.treeDecorations.getProviders().length).toBeGreaterThan(0)
    expect(host.tabKinds.get("creative")).toBeDefined()
    expect(host.editorExtensions.getTiptapPluginBridges().length).toBeGreaterThan(0)
    expect(host.editorExtensions.getEditorFrames().length).toBeGreaterThan(0)
    expect(host.editorExtensions.getNoteProviders().length).toBeGreaterThan(0)
    expect(host.editorExtensions.getNoteTrails().length).toBeGreaterThan(0)
    expect(host.tasks.getActiveTasks().some((t) => t.moduleId === "amby.creative")).toBe(true)

    await host.deactivateModule("amby.creative")

    expect(i18n.hasResourceBundle("ru", "amby.creative")).toBe(false)
    expect(i18n.hasResourceBundle("en", "amby.creative")).toBe(false)

    expect(host.commands.getCommand("creative")).toBeUndefined()
    expect(host.panels.getPanel("creativeTree")).toBeUndefined()
    expect(host.panels.getFilesViews()).toEqual([])
    expect(host.panels.getCreateSections()).toEqual([])
    expect(host.panels.getEmptyTabSections()).toEqual([])
    expect(host.treeDecorations.getProviders()).toEqual([])
    expect(host.tabKinds.get("creative")).toBeUndefined()
    expect(host.editorExtensions.getTiptapPluginBridges()).toEqual([])
    expect(host.editorExtensions.getEditorFrames()).toEqual([])
    expect(host.editorExtensions.getNoteProviders()).toEqual([])
    expect(host.editorExtensions.getNoteTrails()).toEqual([])
    expect(host.tasks.getActiveTasks().some((t) => t.moduleId === "amby.creative")).toBe(false)
  }, 60_000)

  it("buildPlugins outputs only plugin packages and catalog entries (zero built-in modules)", async () => {
    const { buildPlugins, generateKeyPair } = await loadBuildHelpers()
    const outDir = mkdtempSync(path.join(tmpdir(), "amby-plugins-build-"))
    tempDirs.push(outDir)

    const { privateKeyHex, publicKeyHex } = generateKeyPair()
    const keyId = "amby-test-ephemeral-plugins"

    const result = await buildPlugins({
      outDir,
      appVersion: packageJson.version,
      signingKeyHex: privateKeyHex,
      keyId,
      expectedPublicKeyHex: publicKeyHex,
    })

    const expectedFilename = `amby.creative-${packageJson.version}.amby-pkg`
    const files = readdirSync(outDir).sort()
    expect(files).toEqual([expectedFilename, "catalog.json", "manifest.json", "versions.json"])
    expect(Object.keys(result.catalog.packages)).toEqual(["amby.creative"])
  }, 60_000)
})
