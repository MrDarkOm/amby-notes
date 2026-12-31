import { validatePluginTokens } from "../../../themes/plugin-tokens.ts"
import { PACKAGE_FORMAT_VERSION, type PackageManifest } from "./types.ts"
import * as semver from "semver"

/**
 * Supported plugin API version. Must stay identical to `PLUGIN_API_VERSION` in
 * `src-tauri/src/package_manager/verification.rs` (guarded by `signing-trust.test.ts`).
 */
export const PLUGIN_API_VERSION = 1

/**
 * Package versions use strict SemVer. Dependency strings preserve the legacy
 * meaning of an exact version (the installed version must be at least that
 * version). Explicit ranges use complete versions with ^, ~, =, <, <=, >,
 * >= or a space-separated intersection; partials, OR and hyphens are refused.
 */
function parseStrictVersion(value: string, field: string): string {
  const parsed = strictVersion(value)
  if (!parsed) {
    throw new Error(`Invalid ${field}: ${value}`)
  }
  return parsed
}

function strictVersion(value: string): string | null {
  if (typeof value !== "string") return null
  if (value.length > 128 || value !== value.trim() || !/^\d/.test(value)) return null
  const parsed = semver.parse(value)
  if (!parsed) return null
  if (
    parsed.prerelease.some(
      (part) => /^\d+$/.test(String(part)) && !Number.isSafeInteger(Number(part)),
    )
  )
    return null
  return value
}

export function isStrictSemver(value: unknown): value is string {
  return typeof value === "string" && strictVersion(value) !== null
}

export function isValidPackageModuleId(value: unknown): value is string {
  return validModuleId(value)
}

function validModuleId(value: unknown): value is string {
  if (
    typeof value !== "string" ||
    value.length > 128 ||
    !/^[a-z0-9][a-z0-9._+-]*$/i.test(value) ||
    value.endsWith(".")
  )
    return false
  const stem = value.split(".")[0]!.toUpperCase()
  return !/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/.test(stem)
}

function dependencyRange(value: string): string | null {
  const exact = strictVersion(value)
  if (exact) return `>=${exact}`
  if (value === "*") return "*"
  if (!value || value.length > 1024 || value !== value.trim()) return null
  const parts = value.split(" ")
  if (
    !parts.every((part) => {
      const match = /^(>=|<=|>|<|=|\^|~)(.+)$/.exec(part)
      return match && strictVersion(match[2]!) !== null
    })
  )
    return null
  return semver.validRange(value)
}

function validateVersionField(value: unknown, field: string): string | undefined {
  if (typeof value !== "string" || !strictVersion(value)) {
    return `Manifest must specify a valid ${field} (strict SemVer)`
  }
  return undefined
}

/**
 * Validates package manifest structure and required fields.
 */
export function validateManifest(
  raw: unknown,
  options?: { requireSignature?: boolean },
): {
  valid: boolean
  error?: string
  manifest?: PackageManifest
} {
  if (!raw || typeof raw !== "object") {
    return { valid: false, error: "Manifest must be an object" }
  }

  const m = raw as Partial<PackageManifest>

  if (m.formatVersion !== PACKAGE_FORMAT_VERSION) {
    return {
      valid: false,
      error: `Unsupported package formatVersion: ${m.formatVersion}, expected ${PACKAGE_FORMAT_VERSION}`,
    }
  }

  if (!validModuleId(m.id)) {
    return { valid: false, error: "Manifest must specify a valid alphanumeric id" }
  }

  if (!m.name || typeof m.name !== "string") {
    return { valid: false, error: "Manifest must specify a name" }
  }

  const versionError = validateVersionField(m.version, "version")
  if (versionError) {
    return { valid: false, error: versionError }
  }

  if (!m.publisher || typeof m.publisher !== "string") {
    return { valid: false, error: "Manifest must specify a publisher" }
  }

  if (m.kind !== "official" && m.kind !== "community") {
    return { valid: false, error: "Manifest kind must be 'official' or 'community'" }
  }

  if (m.apiVersion != null) {
    if (typeof m.apiVersion !== "number" || !Number.isInteger(m.apiVersion) || m.apiVersion < 1) {
      return { valid: false, error: "Manifest apiVersion must be a positive integer" }
    }
  }

  const minVersionError = validateVersionField(m.minAppVersion, "minAppVersion")
  if (minVersionError) {
    return { valid: false, error: minVersionError }
  }

  if (m.maxAppVersion != null) {
    const maxVersionError = validateVersionField(m.maxAppVersion, "maxAppVersion")
    if (maxVersionError) {
      return { valid: false, error: maxVersionError }
    }
    if (semver.gt(m.minAppVersion!, m.maxAppVersion as string)) {
      return { valid: false, error: "minAppVersion cannot exceed maxAppVersion" }
    }
  }

  if (!m.entry || typeof m.entry !== "string") {
    return { valid: false, error: "Manifest must specify an entry file" }
  }

  if (!Array.isArray(m.permissions)) {
    return { valid: false, error: "Manifest must declare a permissions array" }
  }

  if (!m.checksums || typeof m.checksums !== "object") {
    return { valid: false, error: "Manifest must contain file checksums" }
  }

  if (m.tokens !== undefined && !validatePluginTokens(m.id, m.tokens)) {
    return { valid: false, error: "Manifest contains invalid plugin tokens" }
  }

  const requireSignature = options?.requireSignature ?? true
  if (requireSignature) {
    if (!m.signature || typeof m.signature !== "object" || !m.signature.keyId || !m.signature.sig) {
      return { valid: false, error: "Manifest must include signature with keyId and sig" }
    }
  } else if (m.signature !== undefined) {
    if (
      !m.signature ||
      typeof m.signature !== "object" ||
      typeof m.signature.keyId !== "string" ||
      typeof m.signature.sig !== "string"
    ) {
      return { valid: false, error: "Manifest signature must have string keyId and sig" }
    }
  }

  if (m.dependencies != null) {
    if (!m.dependencies || typeof m.dependencies !== "object" || Array.isArray(m.dependencies)) {
      return { valid: false, error: "Manifest dependencies must be a module-to-version map" }
    }
    for (const [dependencyId, requirement] of Object.entries(m.dependencies)) {
      if (!validModuleId(dependencyId) || dependencyId === m.id) {
        return { valid: false, error: `Invalid dependency module id: ${dependencyId}` }
      }
      if (typeof requirement !== "string" || !dependencyRange(requirement)) {
        return { valid: false, error: `Invalid dependency version range: ${requirement}` }
      }
    }
  }

  return { valid: true, manifest: m as PackageManifest }
}

/**
 * Compare two semver strings: a < b (-1), a === b (0), a > b (1).
 */
export function compareSemver(a: string, b: string): number {
  return semver.compare(parseStrictVersion(a, "version"), parseStrictVersion(b, "version"))
}

/**
 * Where this build of Amby stands against a version limit of a package. A beta or Dev build carries the
 * code of the version it leads to, so against a final version it counts as that version, which is also
 * what the native check compares. A limit that names a prerelease is compared exactly.
 */
export function compareAppVersion(appVersion: string, limit: string): number {
  const app = parseStrictVersion(appVersion, "version")
  const bound = parseStrictVersion(limit, "version")
  if (semver.prerelease(bound)) return semver.compare(app, bound)
  return semver.compare(`${semver.major(app)}.${semver.minor(app)}.${semver.patch(app)}`, bound)
}

/**
 * Validates API compatibility of the package against current app version.
 *
 * Packages declaring `apiVersion` must match `PLUGIN_API_VERSION` and satisfy
 * `minAppVersion <= currentAppVersion <= maxAppVersion` (with `maxAppVersion` optional),
 * where a beta or Dev build counts as its final version (`compareAppVersion`).
 * Legacy packages without `apiVersion` are accepted only as exact pins (`min === max === current`).
 */
export function validateApiCompatibility(
  manifest: PackageManifest,
  currentAppVersion: string,
): { compatible: boolean; reason?: string } {
  const current = strictVersion(currentAppVersion)
  const min = strictVersion(manifest.minAppVersion)
  // The native staging step serializes an absent bound as `null`; both mean "no upper bound".
  const max = manifest.maxAppVersion != null ? strictVersion(manifest.maxAppVersion) : null
  if (
    !current ||
    !min ||
    (manifest.maxAppVersion != null && !max) ||
    (max && semver.gt(min, max))
  ) {
    return {
      compatible: false,
      reason: "Package or application version is not valid strict SemVer",
    }
  }

  if (manifest.apiVersion == null) {
    if (!max || semver.compare(current, min) !== 0 || semver.compare(current, max) !== 0) {
      return {
        compatible: false,
        reason: `Legacy package without apiVersion must exactly pin Amby ${currentAppVersion}`,
      }
    }
    return { compatible: true }
  }

  if (manifest.apiVersion !== PLUGIN_API_VERSION) {
    return {
      compatible: false,
      reason: `Unsupported plugin apiVersion ${manifest.apiVersion} (supported: ${PLUGIN_API_VERSION})`,
    }
  }

  if (compareAppVersion(current, min) < 0) {
    return {
      compatible: false,
      reason: `Requires Amby ${manifest.minAppVersion} or higher (current: ${currentAppVersion})`,
    }
  }

  if (max && compareAppVersion(current, max) > 0) {
    return {
      compatible: false,
      reason: `Incompatible with Amby ${currentAppVersion} (maximum supported: ${manifest.maxAppVersion})`,
    }
  }

  return { compatible: true }
}

/**
 * Validates that all files in a package are strictly confined to the package directory.
 * Rejects path traversal (..), absolute paths, and drive letters.
 */
export function validatePathConfinement(paths: string[]): {
  safe: boolean
  offendingPath?: string
} {
  for (const p of paths) {
    const normalized = p.replace(/\\/g, "/")
    if (
      normalized.startsWith("/") ||
      normalized.includes("..") ||
      /^[a-zA-Z]:/.test(normalized) ||
      normalized.includes("\0")
    ) {
      return { safe: false, offendingPath: p }
    }
  }
  return { safe: true }
}

/**
 * Fast string SHA-256 calculation using Web Crypto when available.
 */
export async function sha256Hex(content: string): Promise<string> {
  if (typeof crypto !== "undefined" && crypto.subtle) {
    const encoder = new TextEncoder()
    const data = encoder.encode(content)
    const hashBuffer = await crypto.subtle.digest("SHA-256", data)
    const hashArray = Array.from(new Uint8Array(hashBuffer))
    return hashArray.map((b) => b.toString(16).padStart(2, "0")).join("")
  }
  // Fallback deterministic hash for test/node environments without subtle crypto
  let hash = 0
  for (let i = 0; i < content.length; i++) {
    hash = (hash << 5) - hash + content.charCodeAt(i)
    hash |= 0
  }
  return Math.abs(hash).toString(16).padStart(64, "0")
}

/**
 * Validates file checksums against manifest declarations.
 */
export async function validateChecksums(
  files: Record<string, string>,
  declaredChecksums: Record<string, string>,
): Promise<{ valid: boolean; mismatchedFile?: string }> {
  for (const [relPath, declaredHash] of Object.entries(declaredChecksums)) {
    const fileContent = files[relPath]
    if (fileContent === undefined) {
      return { valid: false, mismatchedFile: relPath }
    }
    const computedHash = await sha256Hex(fileContent)
    if (computedHash.toLowerCase() !== declaredHash.toLowerCase()) {
      return { valid: false, mismatchedFile: relPath }
    }
  }
  return { valid: true }
}

/**
 * Official package-signing key. The previous key `amby-official-2026` leaked
 * (its private half was committed) and is revoked: it is trusted nowhere.
 * See docs/security-advisories.md (MOD-01). Keep both values in sync with
 * `OFFICIAL_ED25519_KEY_ID` / `OFFICIAL_ED25519_PUBLIC_KEY_HEX` in
 * `src-tauri/src/package_manager/verification.rs` (a test enforces it).
 */
export const OFFICIAL_ED25519_KEY_ID = "amby-official-2026-11"
// Public half of `amby-official-2026-11` (private half only in the owner's macOS
// Keychain). Must equal OFFICIAL_ED25519_PUBLIC_KEY_HEX in package_manager/verification.rs.
export const OFFICIAL_ED25519_PUBLIC_KEY_HEX =
  "84ea52d28bb574f90353409e5046c92000de6a5ecdc95daf983ac0dad26ffcd1"

export interface OfficialTrustAnchor {
  keyId: string
  publicKeyHex: string
}

export const OFFICIAL_TRUST_ANCHOR: OfficialTrustAnchor = {
  keyId: OFFICIAL_ED25519_KEY_ID,
  publicKeyHex: OFFICIAL_ED25519_PUBLIC_KEY_HEX,
}

/** True for a 32-byte key that is not the all-zero placeholder. */
export function isProvisionedPublicKey(publicKeyHex: string): boolean {
  return /^[0-9a-fA-F]{64}$/.test(publicKeyHex) && !/^0+$/.test(publicKeyHex)
}

/**
 * Returns canonical serialized UTF-8 bytes of the manifest for cryptographic signing/verification.
 */
export function canonicalManifestBytes(manifest: PackageManifest): Uint8Array {
  const sortedChecksums: Record<string, string> = {}
  for (const k of Object.keys(manifest.checksums ?? {}).sort()) {
    sortedChecksums[k] = manifest.checksums[k]!
  }

  const payload: Record<string, unknown> = {}
  if (manifest.apiVersion != null) {
    payload.apiVersion = manifest.apiVersion
  }
  payload.checksums = sortedChecksums
  payload.entry = manifest.entry
  payload.formatVersion = manifest.formatVersion
  payload.id = manifest.id
  payload.kind = manifest.kind
  if (manifest.maxAppVersion != null) {
    payload.maxAppVersion = manifest.maxAppVersion
  }
  payload.minAppVersion = manifest.minAppVersion
  payload.name = manifest.name
  payload.permissions = manifest.permissions
  payload.publisher = manifest.publisher
  if (manifest.style !== undefined) {
    payload.style = manifest.style
  }
  const encoder = new TextEncoder()
  if (manifest.tokens === undefined) {
    return encoder.encode(JSON.stringify({ ...payload, version: manifest.version }))
  }

  const prefix = JSON.stringify(payload).slice(0, -1)
  const version = JSON.stringify(manifest.version)
  // Write entries explicitly so numeric names follow Rust's lexical map order.
  const entries = Object.keys(manifest.tokens)
    .sort()
    .map((name) => {
      const { dark, description, kind, light } = manifest.tokens![name]!
      return `${JSON.stringify(name)}:${JSON.stringify({ dark, description, kind, light })}`
    })
  return new TextEncoder().encode(`${prefix},"tokens":{${entries.join(",")}},"version":${version}}`)
}

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(hex.length / 2)
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16)
  }
  return bytes
}

/**
 * Cryptographically verifies an Ed25519 signature over a byte message.
 */
export async function verifyEd25519Signature(
  publicKeyHex: string,
  message: Uint8Array,
  signatureStr: string,
): Promise<boolean> {
  try {
    // The all-zero placeholder (or any malformed key) never verifies.
    if (!isProvisionedPublicKey(publicKeyHex)) {
      return false
    }
    const cleanSig = signatureStr.startsWith("ed25519:")
      ? signatureStr.slice("ed25519:".length)
      : signatureStr

    if (cleanSig.length !== 128 || !/^[0-9a-fA-F]{128}$/.test(cleanSig)) {
      return false
    }

    // Plain hex decoding: the app's webview has no Node `Buffer`.
    const pubBytes = hexToBytes(publicKeyHex)
    const sigBytes = hexToBytes(cleanSig)

    const key = await crypto.subtle.importKey("raw", pubBytes, { name: "Ed25519" }, false, [
      "verify",
    ])
    return await crypto.subtle.verify("Ed25519", key, sigBytes, new Uint8Array(message))
  } catch {
    return false
  }
}

/**
 * Validates official signature with real Ed25519 cryptography.
 */
export async function validateSignature(
  manifest: PackageManifest,
  trust: OfficialTrustAnchor = OFFICIAL_TRUST_ANCHOR,
): Promise<boolean> {
  if (manifest.kind !== "official") {
    // Community plugins can have community signatures or be unsigned
    return true
  }
  const { keyId, sig } = manifest.signature
  if (keyId !== trust.keyId) {
    return false
  }
  if (typeof sig !== "string" || !sig.startsWith("ed25519:")) {
    return false
  }
  const message = canonicalManifestBytes(manifest)
  return verifyEd25519Signature(trust.publicKeyHex, message, sig)
}

/**
 * Validates that all package dependencies are satisfied by installed modules.
 */
export function validateDependencies(
  manifest: PackageManifest,
  installedModules: Record<string, { activeVersion: string }>,
): { satisfied: boolean; missing: string[] } {
  if (!manifest.dependencies) return { satisfied: true, missing: [] }

  const missing: string[] = []
  for (const [depId, requiredVersion] of Object.entries(manifest.dependencies)) {
    const installed = Object.prototype.hasOwnProperty.call(installedModules, depId)
      ? installedModules[depId]
      : undefined
    if (!installed) {
      missing.push(`${depId}@${requiredVersion}`)
      continue
    }
    const installedVersion = strictVersion(installed.activeVersion)
    const range = dependencyRange(requiredVersion)
    if (!installedVersion || !range || !semver.satisfies(installedVersion, range)) {
      missing.push(`${depId}@${requiredVersion} (installed: ${installed.activeVersion})`)
    }
  }

  return {
    satisfied: missing.length === 0,
    missing,
  }
}
