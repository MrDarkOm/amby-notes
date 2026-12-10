import { getCurrentAppVersion } from "@/lib/app-updater"
import { toCanonicalModuleId } from "../types"
import { catalogDownloadUrl, getCatalogModule } from "./catalog"
import { installFromRemoteUrl } from "./installer"
import {
  isValidReleaseDownloadUrl,
  refreshPluginRegistry,
  resolvePluginForApp,
  type RefreshPluginRegistryOptions,
  type ResolvePluginOptions,
} from "./registry"
import type { InstallResult, ResolvedStorePlugin } from "./types"
import { validateApiCompatibility } from "./validator"

export interface InstallCatalogModuleOptions
  extends RefreshPluginRegistryOptions, ResolvePluginOptions {
  appVersion?: string
  automatic?: boolean
  /** Optional pre-resolved store entry to avoid redundant metadata fetches. */
  resolved?: ResolvedStorePlugin | null
}

/**
 * Resolves the newest compatible version of a plugin from the remote registry (falling back to
 * cache/snapshot when offline) and downloads, verifies, and publishes it through the package
 * pipeline. A failure comes back as the result; the caller shows it with `reportInstallFailure`.
 */
export async function installCatalogModule(
  moduleId: string,
  options?: InstallCatalogModuleOptions,
): Promise<{ result: InstallResult; targetVersion: string }> {
  const canonicalId = toCanonicalModuleId(moduleId)
  const appVersion = options?.appVersion ?? (await getCurrentAppVersion())

  let resolved = options?.resolved ?? null
  if (!resolved) {
    const { entries } = await refreshPluginRegistry(options)
    const registryEntry = entries.find((entry) => toCanonicalModuleId(entry.id) === canonicalId)
    if (registryEntry) {
      resolved = await resolvePluginForApp(registryEntry, appVersion, options)
    }
  }

  let targetVersion = resolved?.compatibleVersion?.version ?? ""
  let downloadUrl = resolved?.downloadUrl ?? null

  if (!downloadUrl) {
    // When online and the plugin repo reports no compatible version for this app, refuse clearly.
    if (resolved && !resolved.offline) {
      return {
        result: {
          success: false,
          moduleId: canonicalId,
          error: `No compatible release of ${canonicalId} for Amby ${appVersion}`,
          errorCode: "INCOMPATIBLE_VERSION",
        },
        targetVersion: "",
      }
    }

    // Offline/cache fallback for snapshot plugins (e.g. amby.creative).
    const catalogEntry = await getCatalogModule(canonicalId)
    if (
      catalogEntry?.manifest &&
      validateApiCompatibility(catalogEntry.manifest, appVersion).compatible
    ) {
      targetVersion = catalogEntry.latestVersion
      downloadUrl = catalogDownloadUrl(canonicalId, targetVersion, catalogEntry)
    }
    if (resolved?.offline && !downloadUrl) {
      return {
        result: {
          success: false,
          moduleId: canonicalId,
          error: `Release metadata for ${canonicalId} is unavailable`,
          errorCode: "RELEASE_NOT_FOUND",
        },
        targetVersion: "",
      }
    }
  }

  if (!downloadUrl || !isValidReleaseDownloadUrl(downloadUrl)) {
    return {
      result: {
        success: false,
        moduleId: canonicalId,
        error: `Plugin ${canonicalId} is not available in the catalog`,
        errorCode: "CATALOG_ERROR",
      },
      targetVersion,
    }
  }

  const result = await installFromRemoteUrl(downloadUrl, appVersion, options?.automatic)
  return { result, targetVersion }
}
