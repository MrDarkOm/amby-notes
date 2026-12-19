import { isReservedCommunityPluginId, toCanonicalModuleId } from "../types"
import type { PackageManifest } from "../package-manager/types"
import {
  OFFICIAL_TRUST_ANCHOR,
  type OfficialTrustAnchor,
  validateApiCompatibility,
  validateChecksums,
  validateManifest,
  validatePathConfinement,
  validateSignature,
} from "../package-manager/validator"

/**
 * Installed (package-manager) third-party modules are untrusted JavaScript. Until they
 * run in a real isolation boundary (a Worker prototype does not prove one) they must not
 * be imported into the privileged renderer.
 *
 * Flip this only together with a verified isolation runtime and packaged-CSP checks; it
 * is intentionally a code constant, not a user setting.
 */
export const INSTALLED_MODULE_EXECUTION_ENABLED = false

export function canExecuteInstalledModules(): boolean {
  return INSTALLED_MODULE_EXECUTION_ENABLED
}

/**
 * Narrow allow-list of official Amby packages that may run in the renderer after passing
 * both Rust and TypeScript signature, checksum, kind, id, and exact app-version checks.
 * Must stay identical to `TRUSTED_OFFICIAL_RENDERER_MODULES` in `src-tauri/src/package_manager/verification.rs`.
 */
export const TRUSTED_OFFICIAL_RENDERER_MODULES: readonly string[] = Object.freeze(["amby.creative"])

export function isTrustedOfficialRendererModule(moduleId: string): boolean {
  const canonicalId = toCanonicalModuleId(moduleId)
  return TRUSTED_OFFICIAL_RENDERER_MODULES.includes(canonicalId)
}

export type OfficialExecutionRefusalReason =
  | "not_allowlisted"
  | "invalid_manifest"
  | "not_official"
  | "incompatible_app_version"
  | "invalid_paths"
  | "missing_entry"
  | "checksum_mismatch"
  | "invalid_signature"

export type OfficialExecutionDecision =
  | { allowed: true; manifest: PackageManifest }
  | { allowed: false; reason: OfficialExecutionRefusalReason }

export interface OfficialPackageExecutionInput {
  moduleId: string
  manifest: unknown
  files: Record<string, string>
  currentAppVersion: string
}

/**
 * Verifies every condition required before a downloaded official package may execute in
 * the main renderer: manifest validity, explicit allow-list + id match, `kind === "official"`,
 * app version range, safe relative paths, complete matching SHA-256 checksums, and real
 * Ed25519 signature against the official trust anchor.
 */
export async function evaluateTrustedOfficialPackageExecution(
  input: OfficialPackageExecutionInput,
  trust: OfficialTrustAnchor = OFFICIAL_TRUST_ANCHOR,
): Promise<OfficialExecutionDecision> {
  const manifestCheck = validateManifest(input.manifest)
  if (!manifestCheck.valid || !manifestCheck.manifest) {
    return { allowed: false, reason: "invalid_manifest" }
  }
  const manifest = manifestCheck.manifest

  const requestedId = toCanonicalModuleId(input.moduleId)
  if (manifest.id !== requestedId || !isTrustedOfficialRendererModule(manifest.id)) {
    return { allowed: false, reason: "not_allowlisted" }
  }

  if (manifest.kind !== "official") {
    return { allowed: false, reason: "not_official" }
  }

  const compat = validateApiCompatibility(manifest, input.currentAppVersion)
  if (!compat.compatible) {
    return { allowed: false, reason: "incompatible_app_version" }
  }

  const filePaths = Object.keys(input.files)
  const declaredPaths = [manifest.entry, ...(manifest.style ? [manifest.style] : [])]
  if (!validatePathConfinement(filePaths).safe || !validatePathConfinement(declaredPaths).safe) {
    return { allowed: false, reason: "invalid_paths" }
  }

  if (
    !Object.prototype.hasOwnProperty.call(input.files, manifest.entry) ||
    !Object.prototype.hasOwnProperty.call(manifest.checksums, manifest.entry)
  ) {
    return { allowed: false, reason: "missing_entry" }
  }
  if (
    manifest.style &&
    (!Object.prototype.hasOwnProperty.call(input.files, manifest.style) ||
      !Object.prototype.hasOwnProperty.call(manifest.checksums, manifest.style))
  ) {
    return { allowed: false, reason: "checksum_mismatch" }
  }

  // Every supplied file must be declared in checksums, and every declared file must match.
  const expectedKeys = Object.keys(manifest.checksums).sort()
  const actualKeys = filePaths.slice().sort()
  if (
    expectedKeys.length !== actualKeys.length ||
    expectedKeys.some((key, idx) => key !== actualKeys[idx])
  ) {
    return { allowed: false, reason: "checksum_mismatch" }
  }

  const checksumResult = await validateChecksums(input.files, manifest.checksums)
  if (!checksumResult.valid) {
    return { allowed: false, reason: "checksum_mismatch" }
  }

  const sigValid = await validateSignature(manifest, trust)
  if (!sigValid) {
    return { allowed: false, reason: "invalid_signature" }
  }

  return { allowed: true, manifest }
}

export type CommunityExecutionRefusalReason =
  | "third_party_disabled"
  | "not_community"
  | "invalid_manifest"
  | "reserved_id"
  | "missing_api_version"
  | "incompatible_app_version"
  | "invalid_paths"
  | "missing_entry"
  | "checksum_mismatch"

export type CommunityExecutionDecision =
  | { allowed: true; manifest: PackageManifest }
  | { allowed: false; reason: CommunityExecutionRefusalReason }

export interface CommunityPluginExecutionInput {
  moduleId: string
  trust: string | undefined
  thirdPartyPluginsEnabled: boolean
  manifest: unknown
  files: Record<string, string>
  currentAppVersion: string
}

/**
 * Verifies every condition required before an installed community (third-party) plugin may
 * execute in the renderer under the Obsidian trust model: global "Third-party plugins" switch
 * enabled, `trust === "community"`, `kind === "community"`, non-reserved plugin ID, explicit
 * supported `apiVersion`, app version compatibility, safe paths, and matching local SHA-256
 * checksums. Official packages must never take this path.
 */
export async function evaluateCommunityPluginExecution(
  input: CommunityPluginExecutionInput,
): Promise<CommunityExecutionDecision> {
  if (!input.thirdPartyPluginsEnabled) {
    return { allowed: false, reason: "third_party_disabled" }
  }

  if (input.trust !== "community") {
    return { allowed: false, reason: "not_community" }
  }

  const manifestCheck = validateManifest(input.manifest, { requireSignature: false })
  if (!manifestCheck.valid || !manifestCheck.manifest) {
    return { allowed: false, reason: "invalid_manifest" }
  }
  const manifest = manifestCheck.manifest

  const requestedId = toCanonicalModuleId(input.moduleId)
  if (manifest.id !== requestedId || isReservedCommunityPluginId(manifest.id)) {
    return { allowed: false, reason: "reserved_id" }
  }

  if (manifest.kind !== "community") {
    return { allowed: false, reason: "not_community" }
  }

  if (manifest.apiVersion == null) {
    return { allowed: false, reason: "missing_api_version" }
  }

  const compat = validateApiCompatibility(manifest, input.currentAppVersion)
  if (!compat.compatible) {
    return { allowed: false, reason: "incompatible_app_version" }
  }

  const filePaths = Object.keys(input.files)
  const declaredPaths = [manifest.entry, ...(manifest.style ? [manifest.style] : [])]
  if (!validatePathConfinement(filePaths).safe || !validatePathConfinement(declaredPaths).safe) {
    return { allowed: false, reason: "invalid_paths" }
  }

  if (
    !Object.prototype.hasOwnProperty.call(input.files, manifest.entry) ||
    !Object.prototype.hasOwnProperty.call(manifest.checksums, manifest.entry)
  ) {
    return { allowed: false, reason: "missing_entry" }
  }
  if (
    manifest.style &&
    (!Object.prototype.hasOwnProperty.call(input.files, manifest.style) ||
      !Object.prototype.hasOwnProperty.call(manifest.checksums, manifest.style))
  ) {
    return { allowed: false, reason: "checksum_mismatch" }
  }

  const expectedKeys = Object.keys(manifest.checksums).sort()
  const actualKeys = filePaths.slice().sort()
  if (
    expectedKeys.length !== actualKeys.length ||
    expectedKeys.some((key, idx) => key !== actualKeys[idx])
  ) {
    return { allowed: false, reason: "checksum_mismatch" }
  }

  const checksumResult = await validateChecksums(input.files, manifest.checksums)
  if (!checksumResult.valid) {
    return { allowed: false, reason: "checksum_mismatch" }
  }

  return { allowed: true, manifest }
}
