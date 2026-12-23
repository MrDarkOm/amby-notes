import { findModule } from "@/components/workspace/modules"
import { isPackagedPluginInstall } from "./package-manager/controls"
import { toCanonicalModuleId, type GlobalModulesRegistry, type InstalledModule } from "./types"

export type PluginInstallState = "installed" | "needs-download" | "not-installed"

/**
 * Whether a registry entry represents a plugin that was registered (e.g. legacy `source: "builtin"`
 * from pre-Stage-3 builds) but has no downloaded package available in the current build.
 */
export function isPluginNeedingDownloadEntry(
  id: string,
  entry: Partial<InstalledModule> | undefined,
  packaged = isPackagedPluginInstall(),
): boolean {
  if (!entry) return false
  const canonicalId = toCanonicalModuleId(id)
  if (!findModule(canonicalId)?.plugin) return false
  if (!packaged && entry.source === "builtin") return false
  return entry.needsDownload === true || (packaged && entry.source === "builtin")
}

/** Whether a registry entry can be activated right now without downloading a package first. */
export function isInstalledModuleReadyEntry(
  id: string,
  entry: Partial<InstalledModule> | undefined,
  packaged = isPackagedPluginInstall(),
): boolean {
  if (!entry) return false
  return !isPluginNeedingDownloadEntry(id, entry, packaged)
}

/** High-level installation state for a plugin given a loaded global modules registry. */
export function getPluginInstallState(
  registry: Pick<GlobalModulesRegistry, "installed">,
  id: string,
  packaged = isPackagedPluginInstall(),
): PluginInstallState {
  const canonicalId = toCanonicalModuleId(id)
  const entry = registry.installed[canonicalId]
  if (!entry) return "not-installed"
  if (isPluginNeedingDownloadEntry(canonicalId, entry, packaged)) return "needs-download"
  return "installed"
}

/** Canonical IDs of modules and plugins that are installed and ready to activate. */
export function getReadyInstalledModuleIds(
  registry: Pick<GlobalModulesRegistry, "installed">,
  packaged = isPackagedPluginInstall(),
): Set<string> {
  const ready = new Set<string>()
  for (const [id, entry] of Object.entries(registry.installed ?? {})) {
    const canonicalId = toCanonicalModuleId(id)
    if (isInstalledModuleReadyEntry(canonicalId, entry, packaged)) {
      ready.add(canonicalId)
    }
  }
  return ready
}

/** Canonical IDs of plugins that are registered in the global registry but need a download. */
export function getNeedsDownloadPluginIds(
  registry: Pick<GlobalModulesRegistry, "installed">,
  packaged = isPackagedPluginInstall(),
): Set<string> {
  const pending = new Set<string>()
  for (const [id, entry] of Object.entries(registry.installed ?? {})) {
    const canonicalId = toCanonicalModuleId(id)
    if (isPluginNeedingDownloadEntry(canonicalId, entry, packaged)) {
      pending.add(canonicalId)
    }
  }
  return pending
}
