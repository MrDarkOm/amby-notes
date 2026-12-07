import { Buffer } from "node:buffer"
import console from "node:console"
import crypto from "node:crypto"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import process from "node:process"
import { fileURLToPath, pathToFileURL } from "node:url"
import react from "@vitejs/plugin-react"
import ts from "typescript"
import { build as viteBuild } from "vite"

import { OFFICIAL_KEY_ID, publicKeyHexFromPrivate } from "./module-signing-key.mjs"

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const ROOT_DIR = path.resolve(__dirname, "..")
const SRC_ROOT = path.join(ROOT_DIR, "src")
const CREATIVE_ROOT = path.join(SRC_ROOT, "components/workspace/creative")
const CREATIVE_ENTRY = path.join(CREATIVE_ROOT, "creative-module.tsx")
const SHARED_MODULES_FILE = path.join(SRC_ROOT, "lib/modules/host/shared-modules.ts")
const PACKAGE_JSON_FILE = path.join(ROOT_DIR, "package.json")
const RUST_PACKAGE_MANAGER_FILE = path.join(ROOT_DIR, "src-tauri/src/package_manager.rs")

const TRUSTED_PUBLIC_KEY_PLACEHOLDER = "0".repeat(64)

export const PLUGIN_API_VERSION = 1
const CREATIVE_DESCRIPTION =
  "Novel and story writing workspace with scenes, dossiers, and plot tools."

export function readAppVersion() {
  return JSON.parse(readFileSync(PACKAGE_JSON_FILE, "utf8")).version
}

export function rustTrustedPublicKeyHex() {
  const source = readFileSync(RUST_PACKAGE_MANAGER_FILE, "utf8")
  const match = /pub const OFFICIAL_ED25519_PUBLIC_KEY_HEX: &str =\s*"([0-9a-f]{64})"/.exec(source)
  if (!match) throw new Error("Cannot read the trusted public key from package_manager.rs")
  return match[1]
}

export function sha256Hex(content) {
  return crypto.createHash("sha256").update(content, "utf8").digest("hex")
}

export function canonicalManifestBytes(manifest) {
  const sortedChecksums = {}
  for (const k of Object.keys(manifest.checksums || {}).sort()) {
    sortedChecksums[k] = manifest.checksums[k]
  }

  const payload = {}
  if (manifest.apiVersion !== undefined) {
    payload.apiVersion = manifest.apiVersion
  }
  payload.checksums = sortedChecksums
  payload.entry = manifest.entry
  payload.formatVersion = manifest.formatVersion
  payload.id = manifest.id
  payload.kind = manifest.kind
  if (manifest.maxAppVersion !== undefined) {
    payload.maxAppVersion = manifest.maxAppVersion
  }
  payload.minAppVersion = manifest.minAppVersion
  payload.name = manifest.name
  payload.permissions = manifest.permissions
  payload.publisher = manifest.publisher
  payload.version = manifest.version

  return Buffer.from(JSON.stringify(payload), "utf8")
}

export async function signManifest(unsignedManifest, signingKeyHex, keyId = OFFICIAL_KEY_ID) {
  const bytes = canonicalManifestBytes(unsignedManifest)
  const privBytes = Uint8Array.from(Buffer.from(signingKeyHex, "hex"))
  const key = await crypto.subtle.importKey("pkcs8", privBytes, { name: "Ed25519" }, false, [
    "sign",
  ])
  const sigBuffer = await crypto.subtle.sign("Ed25519", key, bytes)
  const sigHex = Buffer.from(sigBuffer).toString("hex")

  return {
    ...unsignedManifest,
    signature: {
      keyId,
      sig: `ed25519:${sigHex}`,
    },
  }
}

export async function verifyManifestSignature(signedManifest, expectedPublicKeyHex, expectedKeyId) {
  if (!signedManifest?.signature) return false
  if (expectedKeyId && signedManifest.signature.keyId !== expectedKeyId) return false
  if (
    !expectedPublicKeyHex ||
    expectedPublicKeyHex === TRUSTED_PUBLIC_KEY_PLACEHOLDER ||
    !/^[0-9a-f]{64}$/i.test(expectedPublicKeyHex)
  ) {
    return false
  }
  const sig = signedManifest.signature.sig
  if (typeof sig !== "string" || !sig.startsWith("ed25519:")) return false
  const sigHex = sig.slice("ed25519:".length)
  if (!/^[0-9a-f]{128}$/i.test(sigHex)) return false

  const bytes = canonicalManifestBytes(signedManifest)
  const pubBytes = Uint8Array.from(Buffer.from(expectedPublicKeyHex, "hex"))
  const sigBytes = Uint8Array.from(Buffer.from(sigHex, "hex"))
  const key = await crypto.subtle.importKey("raw", pubBytes, { name: "Ed25519" }, false, ["verify"])
  return crypto.subtle.verify("Ed25519", key, sigBytes, bytes)
}

/** Reads the exact list of host shared-module keys from `src/lib/modules/host/shared-modules.ts`. */
export function loadSharedModuleIds() {
  const source = readFileSync(SHARED_MODULES_FILE, "utf8")
  const sf = ts.createSourceFile(SHARED_MODULES_FILE, source, ts.ScriptTarget.Latest, true)
  const ids = new Set()

  const visit = (node) => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === "SHARED_MODULES" &&
      node.initializer
    ) {
      let obj = node.initializer
      if (
        ts.isCallExpression(obj) &&
        ts.isPropertyAccessExpression(obj.expression) &&
        obj.expression.name.text === "freeze" &&
        obj.arguments[0]
      ) {
        obj = obj.arguments[0]
      }
      if (ts.isObjectLiteralExpression(obj)) {
        for (const prop of obj.properties) {
          if (ts.isPropertyAssignment(prop)) {
            if (ts.isStringLiteral(prop.name) || ts.isIdentifier(prop.name)) {
              ids.add(prop.name.text)
            }
          }
        }
      }
    }
    ts.forEachChild(node, visit)
  }

  visit(sf)
  if (ids.size === 0) {
    throw new Error(`Could not extract SHARED_MODULES keys from ${SHARED_MODULES_FILE}`)
  }
  return ids
}

function stripScriptExt(spec) {
  return spec.replace(/\.(?:tsx?|mts|cts|jsx?|mjs|cjs)$/u, "")
}

function normalizeSpecifier(source, importer) {
  if (source.startsWith("@/")) {
    return stripScriptExt(source)
  }
  if (path.isAbsolute(source)) {
    const clean = stripScriptExt(source.split("?")[0])
    const rel = path.relative(SRC_ROOT, clean).replace(/\\/gu, "/")
    if (!rel.startsWith("..") && !path.isAbsolute(rel)) {
      return `@/${rel}`
    }
  }
  if (source.startsWith(".") && importer) {
    const cleanImporter = importer.split("?")[0]
    const resolved = stripScriptExt(path.resolve(path.dirname(cleanImporter), source))
    const rel = path.relative(SRC_ROOT, resolved).replace(/\\/gu, "/")
    if (!rel.startsWith("..") && !path.isAbsolute(rel)) {
      return `@/${rel}`
    }
  }
  return source
}

function rewriteSharedImports(code, sharedModuleIds) {
  const sf = ts.createSourceFile("index.js", code, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS)
  const replacements = []
  let modCounter = 0

  for (const stmt of sf.statements) {
    if (!ts.isImportDeclaration(stmt)) continue
    if (!ts.isStringLiteral(stmt.moduleSpecifier)) {
      throw new Error(`Unexpected non-literal import in Workshop bundle: ${stmt.getText(sf)}`)
    }
    const spec = stmt.moduleSpecifier.text
    if (!sharedModuleIds.has(spec)) {
      throw new Error(
        `Workshop bundle emitted an unregistered external import "${spec}". ` +
          "Add it to src/lib/modules/host/shared-modules.ts if it is shared.",
      )
    }

    const call = `__ambyShared(${JSON.stringify(spec)})`
    const clause = stmt.importClause
    let replacement = ""

    if (!clause) {
      replacement = `${call};`
    } else {
      const defaultName = clause.name?.text
      const bindings = clause.namedBindings
      if (bindings && ts.isNamespaceImport(bindings)) {
        const nsName = bindings.name.text
        replacement = defaultName
          ? `const ${nsName}=${call};const ${defaultName}="default" in ${nsName}?${nsName}.default:${nsName};`
          : `const ${nsName}=${call};`
      } else if (bindings && ts.isNamedImports(bindings)) {
        const parts = bindings.elements.map((el) => {
          const local = el.name.text
          if (!el.propertyName) return local
          const prop = ts.isStringLiteral(el.propertyName)
            ? JSON.stringify(el.propertyName.text)
            : el.propertyName.text
          return `${prop}:${local}`
        })
        if (defaultName) {
          const tmp = `__ambyMod${modCounter++}`
          replacement =
            `const ${tmp}=${call};` +
            `const ${defaultName}="default" in ${tmp}?${tmp}.default:${tmp};` +
            (parts.length > 0 ? `const {${parts.join(",")}}=${tmp};` : "")
        } else {
          replacement = parts.length > 0 ? `const {${parts.join(",")}}=${call};` : `${call};`
        }
      } else if (defaultName) {
        const tmp = `__ambyMod${modCounter++}`
        replacement = `const ${tmp}=${call};const ${defaultName}="default" in ${tmp}?${tmp}.default:${tmp};`
      }
    }

    replacements.push({
      start: stmt.getStart(sf),
      end: stmt.getEnd(),
      text: replacement,
    })
  }

  let output = code
  for (let i = replacements.length - 1; i >= 0; i -= 1) {
    const r = replacements[i]
    output = output.slice(0, r.start) + r.text + output.slice(r.end)
  }

  const helper =
    "const __ambyShared=(id)=>{const reg=globalThis.__AMBY_SHARED_MODULES__;" +
    "if(!reg||!Object.prototype.hasOwnProperty.call(reg,id)){" +
    'throw new Error("Missing Amby shared module: "+id);}' +
    "return reg[id];};\n"

  output = helper + output

  // Post-check: zero ImportDeclarations may remain in the package entry.
  const verifySf = ts.createSourceFile(
    "index.js",
    output,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.JS,
  )
  for (const stmt of verifySf.statements) {
    if (ts.isImportDeclaration(stmt)) {
      throw new Error(`Unrewritten import remained in Workshop bundle: ${stmt.getText(verifySf)}`)
    }
  }
  return output
}

function createAmbySharedModulesPlugin(sharedModuleIds) {
  return {
    name: "amby-shared-modules-external",
    enforce: "pre",
    resolveId(source, importer) {
      if (!importer || source.startsWith("\0")) return null
      const normalized = normalizeSpecifier(source, importer)
      if (sharedModuleIds.has(normalized)) {
        return { id: normalized, external: true }
      }
      if (source.startsWith("@/")) {
        throw new Error(
          `Creative Workshop file ${path.relative(ROOT_DIR, importer)} imports forbidden app internal "${source}". ` +
            "Use @amby/plugin-api instead.",
        )
      }
      if (source.startsWith(".")) {
        const cleanImporter = importer.split("?")[0]
        const resolved = path.resolve(path.dirname(cleanImporter), source)
        if (
          cleanImporter.startsWith(CREATIVE_ROOT + path.sep) &&
          !resolved.startsWith(CREATIVE_ROOT + path.sep) &&
          resolved !== CREATIVE_ROOT
        ) {
          throw new Error(
            `Creative Workshop file ${path.relative(ROOT_DIR, cleanImporter)} imports ` +
              `"${normalized}" outside creative/. Use @amby/plugin-api instead.`,
          )
        }
        return null
      }
      // Third-party npm packages (lucide-react, zustand, motion/react, etc.) are bundled into index.js.
      return null
    },
    generateBundle(_options, bundle) {
      for (const item of Object.values(bundle)) {
        if (item.type === "chunk" && item.isEntry) {
          item.code = rewriteSharedImports(item.code, sharedModuleIds)
        }
      }
    },
  }
}

/**
 * Compiles `creative-module.tsx` into a signed `.amby-pkg` package targeting `apiVersion: 1`
 * with `minAppVersion = appVersion` and an open upper app-version bound.
 */
export async function buildCreativePackage({
  outDir = path.join(ROOT_DIR, "dist-plugins"),
  appVersion = readAppVersion(),
  signingKeyHex,
  keyId = OFFICIAL_KEY_ID,
  expectedPublicKeyHex = rustTrustedPublicKeyHex(),
} = {}) {
  if (!signingKeyHex) {
    throw new Error("signingKeyHex is required to sign the Creative Workshop package")
  }
  const derivedPub = publicKeyHexFromPrivate(signingKeyHex)
  if (expectedPublicKeyHex === TRUSTED_PUBLIC_KEY_PLACEHOLDER) {
    throw new Error("Refusing to sign Creative Workshop package against placeholder public key")
  }
  if (derivedPub !== expectedPublicKeyHex) {
    throw new Error("Signing key does not match the expected trusted public key")
  }

  const sharedModuleIds = loadSharedModuleIds()

  const prevNodeEnv = process.env.NODE_ENV
  process.env.NODE_ENV = "production"
  let buildResult
  try {
    buildResult = await viteBuild({
      configFile: false,
      root: ROOT_DIR,
      logLevel: "silent",
      mode: "production",
      plugins: [react(), createAmbySharedModulesPlugin(sharedModuleIds)],
      define: {
        "process.env.NODE_ENV": JSON.stringify("production"),
      },
      build: {
        write: false,
        sourcemap: false,
        cssCodeSplit: false,
        lib: {
          entry: CREATIVE_ENTRY,
          formats: ["es"],
          fileName: () => "index.js",
        },
        rollupOptions: {
          output: {
            codeSplitting: false,
          },
        },
      },
    })
  } finally {
    if (prevNodeEnv === undefined) {
      delete process.env.NODE_ENV
    } else {
      process.env.NODE_ENV = prevNodeEnv
    }
  }

  const outputs = Array.isArray(buildResult) ? buildResult : [buildResult]
  const files = {}
  for (const output of outputs) {
    if (!output || !("output" in output)) continue
    for (const chunkOrAsset of output.output) {
      if (chunkOrAsset.type === "chunk" && chunkOrAsset.isEntry) {
        files["index.js"] = chunkOrAsset.code
      } else if (chunkOrAsset.type === "asset" && chunkOrAsset.fileName.endsWith(".css")) {
        const css =
          typeof chunkOrAsset.source === "string"
            ? chunkOrAsset.source
            : Buffer.from(chunkOrAsset.source).toString("utf8")
        if (css.trim().length > 0) {
          files["style.css"] = css
        }
      }
    }
  }

  if (!files["index.js"]) {
    throw new Error("Vite build did not emit index.js for Creative Workshop")
  }

  const checksums = {}
  let installedSize = 0
  for (const [relPath, content] of Object.entries(files)) {
    checksums[relPath] = sha256Hex(content)
    installedSize += Buffer.byteLength(content, "utf8")
  }

  const unsignedManifest = {
    formatVersion: 1,
    id: "amby.creative",
    name: "Creative Studio",
    version: appVersion,
    publisher: "Amby",
    kind: "official",
    apiVersion: PLUGIN_API_VERSION,
    minAppVersion: appVersion,
    entry: "index.js",
    ...(files["style.css"] ? { style: "style.css" } : {}),
    permissions: [
      "ui-action",
      "ui-panel",
      "read-databases",
      "write-databases",
      "vault.read",
      "vault.write",
    ],
    contributions: {
      commands: ["creative"],
      panels: ["creativeTree"],
      settings: true,
    },
    data: {
      namespace: ".amby/modules/amby.creative",
      uninstallPolicy: "preserve",
    },
    checksums,
  }

  const signedManifest = await signManifest(unsignedManifest, signingKeyHex, keyId)
  const verified = await verifyManifestSignature(signedManifest, expectedPublicKeyHex, keyId)
  if (!verified) {
    throw new Error("Self-verification failed for built amby.creative package")
  }

  const pkgPayload = {
    formatVersion: 1,
    manifest: signedManifest,
    files,
  }

  mkdirSync(outDir, { recursive: true })
  const filename = `amby.creative-${appVersion}.amby-pkg`
  const packagePath = path.join(outDir, filename)
  const jsonStr = JSON.stringify(pkgPayload, null, 2)
  writeFileSync(packagePath, jsonStr, "utf8")

  const downloadSize = Buffer.byteLength(jsonStr, "utf8")
  const sha256 = sha256Hex(jsonStr)

  const repoManifest = {
    id: "amby.creative",
    name: "Creative Studio",
    version: appVersion,
    minAppVersion: appVersion,
    apiVersion: PLUGIN_API_VERSION,
    author: "Amby",
    description: CREATIVE_DESCRIPTION,
  }
  const manifestPath = path.join(outDir, "manifest.json")
  writeFileSync(manifestPath, `${JSON.stringify(repoManifest, null, 2)}\n`, "utf8")

  const versionsMap = {
    [appVersion]: appVersion,
  }
  const versionsPath = path.join(outDir, "versions.json")
  writeFileSync(versionsPath, `${JSON.stringify(versionsMap, null, 2)}\n`, "utf8")

  return {
    filename,
    packagePath,
    manifestPath,
    versionsPath,
    repoManifest,
    versionsMap,
    manifest: signedManifest,
    files,
    sha256,
    downloadSize,
    installedSize,
  }
}

/**
 * Verifies a built `.amby-pkg` archive on disk: structure, version bounds, checksums, and Ed25519 signature.
 * Used by both tests and the CI release workflow before publishing a release.
 */
export async function verifyBuiltPackage(
  packagePath,
  {
    expectedId = "amby.creative",
    expectedAppVersion = readAppVersion(),
    trustedKeyId = OFFICIAL_KEY_ID,
    trustedPublicKeyHex = rustTrustedPublicKeyHex(),
  } = {},
) {
  if (!existsSync(packagePath)) {
    throw new Error(`Package file does not exist: ${packagePath}`)
  }
  const raw = JSON.parse(readFileSync(packagePath, "utf8"))
  if (!raw || raw.formatVersion !== 1 || !raw.manifest || !raw.files) {
    throw new Error(`Invalid .amby-pkg structure in ${packagePath}`)
  }

  const { manifest, files } = raw
  if (manifest.formatVersion !== 1) {
    throw new Error(`Unsupported manifest formatVersion: ${manifest.formatVersion}`)
  }
  if (manifest.id !== expectedId) {
    throw new Error(`Unexpected package id: expected ${expectedId}, got ${manifest.id}`)
  }
  if (manifest.kind !== "official" || manifest.publisher !== "Amby") {
    throw new Error(
      `Package must be an official Amby package (got kind=${manifest.kind}, publisher=${manifest.publisher})`,
    )
  }
  if (manifest.apiVersion !== PLUGIN_API_VERSION) {
    throw new Error(
      `Unexpected package apiVersion: expected ${PLUGIN_API_VERSION}, got ${manifest.apiVersion}`,
    )
  }
  if (
    manifest.version !== expectedAppVersion ||
    manifest.minAppVersion !== expectedAppVersion ||
    manifest.maxAppVersion !== undefined
  ) {
    throw new Error(
      `Package version mismatch: expected version/min=${expectedAppVersion} with open maxAppVersion, got version=${manifest.version} min=${manifest.minAppVersion} max=${manifest.maxAppVersion}`,
    )
  }

  const declared = Object.keys(manifest.checksums ?? {}).sort()
  const actual = Object.keys(files).sort()
  if (declared.length === 0 || JSON.stringify(declared) !== JSON.stringify(actual)) {
    throw new Error("Package file list does not match manifest checksums")
  }
  if (!files[manifest.entry]) {
    throw new Error(`Package entry file missing: ${manifest.entry}`)
  }
  for (const relPath of declared) {
    const computed = sha256Hex(files[relPath])
    if (computed.toLowerCase() !== String(manifest.checksums[relPath]).toLowerCase()) {
      throw new Error(`Checksum mismatch for ${relPath}`)
    }
  }

  const sigOk = await verifyManifestSignature(manifest, trustedPublicKeyHex, trustedKeyId)
  if (!sigOk) {
    throw new Error(`Invalid or untrusted Ed25519 signature in ${packagePath}`)
  }

  return manifest
}

async function runCli() {
  const args = process.argv.slice(2)
  const verifyIndex = args.indexOf("--verify")
  if (verifyIndex !== -1) {
    const targetPath = args[verifyIndex + 1]
    if (!targetPath) {
      throw new Error("Usage: node scripts/build-creative-package.mjs --verify <path-to-.amby-pkg>")
    }
    const manifest = await verifyBuiltPackage(path.resolve(targetPath))
    console.log(
      `✅ Verified official package ${manifest.id}@${manifest.version} (key ${manifest.signature.keyId})`,
    )
    return
  }
  throw new Error(
    "Run `npm run build:plugins` to build and sign plugin packages, or pass --verify <file>.",
  )
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  runCli().catch((err) => {
    console.error("❌", err.message)
    process.exit(1)
  })
}
