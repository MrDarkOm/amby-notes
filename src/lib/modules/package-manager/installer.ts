import * as pluginPort from "@/lib/storage/plugin-port"
import { getCurrentAppVersion } from "@/lib/app-updater"
import { errorType } from "@/lib/logger"
import { isTauri } from "@/lib/storage"
import { type ModuleManifest as BindingModuleManifest } from "@/lib/storage/plugin-port"
import { loadGlobalModulesRegistry, updateGlobalModulesRegistry } from "../global-registry"
import { isReservedBuiltinPackageId, toCanonicalModuleId, type InstalledModule } from "../types"
import { getCatalogModule } from "./catalog"
import { isValidReleaseDownloadUrl } from "./registry"
import type {
  InstallErrorCode,
  InstallResult,
  ModuleUsageInfo,
  PackageManifest,
  StagedPackage,
} from "./types"
import {
  validateApiCompatibility,
  validateChecksums,
  validateDependencies,
  validateManifest,
  validatePathConfinement,
  validateSignature,
} from "./validator"

/** What the backend refused: the code chooses the text, the detail is for the debug log. */
function backendFailure(error: pluginPort.PluginPackageError) {
  return { error: error.detail, errorCode: error.code as InstallErrorCode }
}

// Persistent registry of version history for rollback support
export function loadVersionHistory(): Record<string, string[]> {
  try {
    const raw =
      typeof localStorage !== "undefined"
        ? localStorage.getItem("amby:module-version-history")
        : null
    return raw ? JSON.parse(raw) : {}
  } catch {
    return {}
  }
}

export function saveVersionHistory(history: Record<string, string[]>): void {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem("amby:module-version-history", JSON.stringify(history))
    }
  } catch {
    // Ignore storage errors in restricted envs
  }
}

/**
 * Stages a package for atomic publishing after strict pre-flight validation.
 */
export async function stagePackage(
  manifest: unknown,
  files: Record<string, string>,
): Promise<{
  staged: StagedPackage | null
  error?: string
  errorCode?: InstallErrorCode
}> {
  // 1. Validate manifest structure
  const manifestValidation = validateManifest(manifest)
  if (!manifestValidation.valid || !manifestValidation.manifest) {
    return {
      staged: null,
      error: manifestValidation.error ?? "Invalid manifest",
      errorCode: "STAGING_FAILED",
    }
  }

  const validManifest = manifestValidation.manifest

  // Built-in modules ship inside the app and can never be staged as packages.
  if (isReservedBuiltinPackageId(validManifest.id)) {
    return {
      staged: null,
      error: `Built-in module ${validManifest.id} cannot be staged as a package`,
      errorCode: "STAGING_FAILED",
    }
  }

  // 2. Validate path confinement (reject .., absolute paths, symlink tricks)
  const pathValidation = validatePathConfinement(Object.keys(files))
  if (!pathValidation.safe) {
    return {
      staged: null,
      error: `Path traversal or invalid path detected: ${pathValidation.offendingPath}`,
      errorCode: "PATH_TRAVERSAL",
    }
  }

  // 3. Validate file checksums
  const checksumValidation = await validateChecksums(files, validManifest.checksums)
  if (!checksumValidation.valid) {
    return {
      staged: null,
      error: `Checksum mismatch for file: ${checksumValidation.mismatchedFile}`,
      errorCode: "CHECKSUM_MISMATCH",
    }
  }

  // 4. Validate signature with real Ed25519
  const isSigValid = await validateSignature(validManifest)
  if (!isSigValid) {
    return {
      staged: null,
      error: "Invalid or untrusted package signature",
      errorCode: "INVALID_SIGNATURE",
    }
  }

  let stagingId = `staging-${Date.now()}`

  // 5. If running in Tauri desktop, stage on disk via Rust backend
  if (isTauri()) {
    const res = await pluginPort.stageModulePackage(
      stagingId,
      validManifest as unknown as BindingModuleManifest,
      files,
    )
    if (res.status === "error") {
      return {
        staged: null,
        ...backendFailure(res.error),
      }
    }
    stagingId = res.data.stagingId
  }

  return {
    staged: {
      stagingId,
      manifest: validManifest,
      stagedFiles: files,
      stagedAt: Date.now(),
    },
  }
}

/**
 * Atomically publishes a verified staged package into the global registry.
 */
export async function publishStagedPackage(
  staged: StagedPackage,
  currentAppVersion?: string,
  automatic = false,
): Promise<InstallResult> {
  const manifest = staged.manifest
  const canonicalId = toCanonicalModuleId(manifest.id)
  const appVer = currentAppVersion ?? (await getCurrentAppVersion())

  // 1. API compatibility check
  const compat = validateApiCompatibility(manifest, appVer)
  if (!compat.compatible) {
    return {
      success: false,
      moduleId: canonicalId,
      error: compat.reason,
      errorCode: "INCOMPATIBLE_VERSION",
    }
  }

  // 2. Load global registry to check dependencies and current installed state
  const registry = await loadGlobalModulesRegistry()
  const depCheck = validateDependencies(manifest, registry.installed)
  if (!depCheck.satisfied) {
    return {
      success: false,
      moduleId: canonicalId,
      error: `Missing or incompatible dependencies: ${depCheck.missing.join(", ")}`,
      errorCode: "UNSATISFIED_DEPENDENCIES",
    }
  }

  const existing = registry.installed[canonicalId]
  const previousVersion = existing?.activeVersion

  let installPath: string | undefined
  if (isTauri()) {
    const res = await pluginPort.publishStagedModule(
      staged.stagingId,
      canonicalId,
      manifest.version,
      automatic,
    )
    if (res.status === "error") {
      return {
        success: false,
        moduleId: canonicalId,
        ...backendFailure(res.error),
      }
    }
    installPath = res.data.installPath
  }

  // Persistent version history for rollback
  const historyMap = loadVersionHistory()
  if (!historyMap[canonicalId]) {
    historyMap[canonicalId] = []
  }
  if (previousVersion && !historyMap[canonicalId].includes(previousVersion)) {
    historyMap[canonicalId].push(previousVersion)
  }
  saveVersionHistory(historyMap)

  const newInstalled: InstalledModule = {
    id: canonicalId,
    version: manifest.version,
    activeVersion: manifest.version,
    signatureStatus: manifest.kind === "official" ? "signed" : "unsigned",
    source: manifest.kind === "official" ? "catalog" : "sideload",
    installedAt: Date.now(),
    lastUsedAt: Date.now(),
  }

  // Re-read inside the serialized slot: the publish above took time.
  await updateGlobalModulesRegistry((current) => {
    current.installed[canonicalId] = newInstalled
    if (current.uninstalled) {
      current.uninstalled = current.uninstalled.filter((id) => id !== canonicalId)
    }
  })

  try {
    const { moduleHost } = await import("../host/module-host")
    moduleHost.quarantine.releaseFromQuarantine(canonicalId)
    await moduleHost.refreshInstalledModule(canonicalId, {
      preload: true,
      deferActiveReload: automatic,
    })
  } catch (err) {
    console.error(`Failed to refresh moduleHost for ${canonicalId}:`, err)
  }

  return {
    success: true,
    moduleId: canonicalId,
    installedVersion: manifest.version,
    previousVersion,
    installPath,
  }
}

/**
 * High-level install workflow: stages, verifies, and publishes a package.
 */
export async function installPackage(
  manifest: unknown,
  files: Record<string, string>,
  currentAppVersion?: string,
): Promise<InstallResult> {
  const stageResult = await stagePackage(manifest, files)
  if (!stageResult.staged) {
    return {
      success: false,
      moduleId:
        manifest && typeof manifest === "object" && "id" in manifest
          ? String((manifest as { id: unknown }).id)
          : "unknown",
      error: stageResult.error,
      errorCode: stageResult.errorCode,
    }
  }

  return publishStagedPackage(stageResult.staged, currentAppVersion)
}

/**
 * Rollback a module to its previously installed version.
 */
export async function rollbackModule(moduleId: string): Promise<InstallResult> {
  const canonicalId = toCanonicalModuleId(moduleId)
  const registry = await loadGlobalModulesRegistry()
  const installed = registry.installed[canonicalId]

  if (!installed) {
    return {
      success: false,
      moduleId: canonicalId,
      error: `Module ${canonicalId} is not installed`,
      errorCode: "CATALOG_ERROR",
    }
  }

  if (isTauri()) {
    const res = await pluginPort.rollbackModule(canonicalId)
    if (res.status === "error") {
      return {
        success: false,
        moduleId: canonicalId,
        ...backendFailure(res.error),
      }
    }
    await updateGlobalModulesRegistry((current) => {
      const entry = current.installed[canonicalId]
      if (!entry) return
      entry.activeVersion = res.data.rolledBackToVersion
      entry.version = res.data.rolledBackToVersion
    })

    try {
      const { moduleHost } = await import("../host/module-host")
      await moduleHost.refreshInstalledModule(canonicalId, { preload: true, disposeInactive: true })
    } catch (err) {
      console.error(`Failed to reload moduleHost after rollback of ${canonicalId}:`, err)
    }

    return {
      success: true,
      moduleId: canonicalId,
      installedVersion: res.data.rolledBackToVersion,
      previousVersion: res.data.previousVersion,
      installPath: res.data.activeInstallPath,
    }
  }

  const historyMap = loadVersionHistory()
  const history = historyMap[canonicalId] ?? []
  if (history.length === 0) {
    return {
      success: false,
      moduleId: canonicalId,
      error: `No previous version available for rollback of ${canonicalId}`,
      errorCode: "CATALOG_ERROR",
    }
  }

  const previousVersion = history.pop()!
  historyMap[canonicalId] = history
  saveVersionHistory(historyMap)

  const currentVersion = installed.activeVersion

  await updateGlobalModulesRegistry((current) => {
    const entry = current.installed[canonicalId]
    if (!entry) return
    entry.activeVersion = previousVersion
    entry.version = previousVersion
  })

  try {
    const { moduleHost } = await import("../host/module-host")
    await moduleHost.refreshInstalledModule(canonicalId, { preload: true, disposeInactive: true })
  } catch (err) {
    console.error(`Failed to reload moduleHost after rollback of ${canonicalId}:`, err)
  }

  return {
    success: true,
    moduleId: canonicalId,
    installedVersion: previousVersion,
    previousVersion: currentVersion,
  }
}

/**
 * Uninstalls a module from the global registry.
 * GUARANTEE: Preserves user documents and .amby/modules/<id>/ data.
 */
export async function uninstallModule(
  moduleId: string,
): Promise<{ success: boolean; error?: string; errorCode?: InstallErrorCode }> {
  const canonicalId = toCanonicalModuleId(moduleId)
  if (isReservedBuiltinPackageId(canonicalId)) {
    return {
      success: false,
      error: `Built-in module ${canonicalId} cannot be uninstalled`,
      errorCode: "UNINSTALL_FAILED",
    }
  }
  const registry = await loadGlobalModulesRegistry()

  if (!registry.installed[canonicalId]) {
    return {
      success: false,
      error: `Module ${canonicalId} is not installed`,
      errorCode: "UNINSTALL_FAILED",
    }
  }

  if (isTauri()) {
    const res = await pluginPort.uninstallModulePackage(canonicalId)
    if (res.status === "error") {
      return { success: false, ...backendFailure(res.error) }
    }
  }

  try {
    const { moduleHost } = await import("../host/module-host")
    await moduleHost.disposeInstalledModule(canonicalId)
  } catch (err) {
    console.error(`Failed to dispose moduleHost after uninstall of ${canonicalId}:`, err)
  }

  // Remove from global installation registry and record in uninstalled
  await updateGlobalModulesRegistry((current) => {
    delete current.installed[canonicalId]
    const uninstalledSet = new Set(current.uninstalled ?? [])
    uninstalledSet.add(canonicalId)
    current.uninstalled = Array.from(uninstalledSet)
  })

  return { success: true }
}

/**
 * Inspects installed size and workspace usage for a module.
 */
export async function getModuleUsage(
  moduleId: string,
  knownWorkspaces: { path: string; enabledModules: string[] }[] = [],
): Promise<ModuleUsageInfo> {
  const canonicalId = toCanonicalModuleId(moduleId)
  const registry = await loadGlobalModulesRegistry()
  const installed = registry.installed[canonicalId]

  let installedSize = 0
  let installedVersions: string[] = []

  if (isTauri()) {
    const listRes = await pluginPort.listInstalledModulePackages()
    if (listRes.status === "ok") {
      const match = listRes.data.find((m) => m.moduleId === canonicalId)
      if (match) {
        installedSize = match.sizeBytes
        installedVersions = match.installedVersions
      }
    }
  }

  const activeVersion = installed?.activeVersion ?? "none"

  if (installedVersions.length === 0) {
    const historyMap = loadVersionHistory()
    const history = historyMap[canonicalId] ?? []
    installedVersions = installed ? [installed.activeVersion, ...history] : []
  }

  if (installedSize === 0 && activeVersion !== "none") {
    const catalogEntry = await getCatalogModule(canonicalId)
    const versionEntry = catalogEntry?.versions[activeVersion]
    installedSize = versionEntry?.installedSize ?? 0
  }

  const enabledInWorkspaces = knownWorkspaces
    .filter((ws) => ws.enabledModules.some((id) => toCanonicalModuleId(id) === canonicalId))
    .map((ws) => ws.path)

  return {
    moduleId: canonicalId,
    installedSize,
    activeVersion,
    installedVersions,
    enabledInWorkspaces,
  }
}

/**
 * Downloads, verifies, and installs a package from a remote URL.
 */
export async function installFromRemoteUrl(
  url: string,
  currentAppVersion?: string,
  automatic = false,
): Promise<InstallResult> {
  if (!isValidReleaseDownloadUrl(url)) {
    return {
      success: false,
      moduleId: "unknown",
      error: "Download URL does not match the allowed GitHub release package URL format",
      errorCode: "STAGING_FAILED",
    }
  }

  if (!isTauri()) {
    try {
      const resp = await fetch(url)
      if (!resp.ok) {
        return {
          success: false,
          moduleId: "unknown",
          error: `HTTP error ${resp.status}`,
          errorCode: "STAGING_FAILED",
        }
      }
      const parsed = (await resp.json()) as { manifest: unknown; files: Record<string, string> }
      return installPackage(parsed.manifest, parsed.files, currentAppVersion)
    } catch (err) {
      return {
        success: false,
        moduleId: "unknown",
        // The reason is for the debug log; the person gets the text of the code.
        error: errorType(err),
        errorCode: "STAGING_FAILED",
      }
    }
  }

  const res = await pluginPort.downloadAndStageModulePackage(url)
  if (res.status === "error") {
    return {
      success: false,
      moduleId: "unknown",
      ...backendFailure(res.error),
    }
  }

  const staged: StagedPackage = {
    stagingId: res.data.stagingId,
    manifest: res.data.manifest as unknown as PackageManifest,
    stagedFiles: {},
    stagedAt: Date.now(),
  }

  return publishStagedPackage(staged, currentAppVersion, automatic)
}
