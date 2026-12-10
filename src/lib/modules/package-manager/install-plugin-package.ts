import { toCanonicalModuleId } from "../types"
import { installBundledPlugin } from "../global-registry"
import { OFFICIAL_PLUGIN_CATALOG } from "./catalog"
import { installCatalogModule } from "./catalog-install"
import { isPackagedPluginInstall } from "./controls"
import { reportInstallFailure } from "./install-errors"
import type { ResolvedStorePlugin } from "./types"

export type PluginInstallOutcome =
  { ok: true; installedVersion?: string } | { ok: false; errorText: string }

export interface InstallPluginPackageOptions {
  resolved?: ResolvedStorePlugin | null
  automatic?: boolean
}

/**
 * Installs or updates a plugin: downloads, verifies, and publishes through the Rust package
 * pipeline in packaged desktop builds, or registers the local source bundle in development.
 */
export async function installPluginPackage(
  pluginId: string,
  options?: InstallPluginPackageOptions,
): Promise<PluginInstallOutcome> {
  const canonicalId = toCanonicalModuleId(pluginId)
  try {
    if (isPackagedPluginInstall()) {
      const resolved = options?.resolved?.downloadUrl ? options.resolved : undefined
      const { result, targetVersion } = options?.automatic
        ? await installCatalogModule(canonicalId, { resolved, automatic: true })
        : resolved
          ? await installCatalogModule(canonicalId, { resolved })
          : await installCatalogModule(canonicalId)
      if (!result.success) {
        return { ok: false, errorText: reportInstallFailure(result.errorCode, result.error) }
      }
      return { ok: true, installedVersion: result.installedVersion ?? (targetVersion || undefined) }
    }
    if (!(await installBundledPlugin(canonicalId))) {
      return { ok: false, errorText: reportInstallFailure("CATALOG_ERROR") }
    }
    return {
      ok: true,
      installedVersion:
        options?.resolved?.compatibleVersion?.version ??
        OFFICIAL_PLUGIN_CATALOG.modules[canonicalId]?.latestVersion,
    }
  } catch (err) {
    return { ok: false, errorText: reportInstallFailure(err) }
  }
}
