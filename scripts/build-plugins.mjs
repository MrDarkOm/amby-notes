import console from "node:console"
import { mkdirSync, writeFileSync } from "node:fs"
import path from "node:path"
import process from "node:process"
import { fileURLToPath, pathToFileURL } from "node:url"

import {
  OFFICIAL_KEY_ID,
  loadSigningKeyHex,
  publicKeyHexFromPrivate,
} from "./module-signing-key.mjs"
import {
  buildCreativePackage,
  readAppVersion,
  rustTrustedPublicKeyHex,
} from "./build-creative-package.mjs"

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const ROOT_DIR = path.resolve(__dirname, "..")
const DIST_DIR = path.join(ROOT_DIR, "dist-plugins")

const TRUSTED_PUBLIC_KEY_PLACEHOLDER = "0".repeat(64)

function verifySigningKey(signingKeyHex, expectedPublicKeyHex) {
  const publicKeyHex = publicKeyHexFromPrivate(signingKeyHex)
  if (expectedPublicKeyHex === TRUSTED_PUBLIC_KEY_PLACEHOLDER) {
    throw new Error(
      "The trusted official public key is still the placeholder (TODO(MOD-01) in package_manager.rs " +
        `and validator.ts). Set OFFICIAL_ED25519_PUBLIC_KEY_HEX to ${publicKeyHex} first.`,
    )
  }
  if (expectedPublicKeyHex !== publicKeyHex) {
    throw new Error(
      "The signing key does not match the trusted official public key in package_manager.rs; " +
        "refusing to build packages the app would reject.",
    )
  }
  return publicKeyHex
}

/**
 * Builds and signs all official downloadable plugin packages (built-in modules ship inside the app
 * and are never packaged).
 */
export async function buildPlugins({
  outDir = DIST_DIR,
  appVersion = readAppVersion(),
  signingKeyHex,
  keyId = OFFICIAL_KEY_ID,
  expectedPublicKeyHex = rustTrustedPublicKeyHex(),
} = {}) {
  const resolvedSigningKeyHex = signingKeyHex ?? loadSigningKeyHex()
  verifySigningKey(resolvedSigningKeyHex, expectedPublicKeyHex)
  mkdirSync(outDir, { recursive: true })

  const creativeBuilt = await buildCreativePackage({
    outDir,
    appVersion,
    signingKeyHex: resolvedSigningKeyHex,
    keyId,
    expectedPublicKeyHex,
  })

  const catalog = {
    revision: new Date().toISOString().split("T")[0],
    generatedAt: new Date().toISOString(),
    packages: {
      [creativeBuilt.manifest.id]: {
        id: creativeBuilt.manifest.id,
        name: creativeBuilt.manifest.name,
        version: creativeBuilt.manifest.version,
        filename: creativeBuilt.filename,
        sha256: creativeBuilt.sha256,
        sizeBytes: creativeBuilt.downloadSize,
        installedSizeBytes: creativeBuilt.installedSize,
        signature: creativeBuilt.manifest.signature,
      },
    },
  }

  const catalogPath = path.join(outDir, "catalog.json")
  writeFileSync(catalogPath, JSON.stringify(catalog, null, 2), "utf8")

  return {
    built: [creativeBuilt],
    catalog,
    catalogPath,
  }
}

async function main() {
  console.log("🔨 Building official .amby-pkg plugin packages...")
  const { built, catalogPath } = await buildPlugins()
  for (const pkg of built) {
    console.log(`✅ Built ${pkg.filename}`)
    console.log(`   SHA-256:   ${pkg.sha256}`)
    console.log(`   Download:  ${pkg.downloadSize} bytes`)
    console.log(`   Installed: ${pkg.installedSize} bytes`)
  }
  console.log(`\n📋 Catalog generated: ${catalogPath}`)
  console.log(
    `\n🎉 All ${built.length} plugin package(s) built and cryptographically verified successfully.`,
  )
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error("❌ Failed to build plugins:", err)
    process.exit(1)
  })
}
