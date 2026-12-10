import { getCurrentAppVersion } from "@/lib/app-updater"
import type { CommunityInstallResult } from "@/lib/bindings"
import { errorType, logger } from "@/lib/logger"
import { toCanonicalModuleId, type InstalledModule } from "../types"
import { installCommunityPluginFromGithub } from "./community-install"
import { reportInstallFailure } from "./install-errors"
import { installPluginPackage } from "./install-plugin-package"
import { isNewerPluginVersion, resolveCommunityGithubPlugin } from "./registry"
import type { ResolvedStorePlugin } from "./types"

type OfficialPluginUpdate = {
  kind: "official"
  id: string
  version: string
  resolved: ResolvedStorePlugin
}

type CommunityPluginUpdate = {
  kind: "community"
  id: string
  version: string
  repo: string
}

export type PluginUpdate = OfficialPluginUpdate | CommunityPluginUpdate

export function getStorePluginUpdate(
  resolved: ResolvedStorePlugin,
  installedVersion: string | undefined,
  community = false,
): PluginUpdate | null {
  const version = resolved.compatibleVersion?.version
  if (!version || !installedVersion || !isNewerPluginVersion(version, installedVersion)) return null
  const id = toCanonicalModuleId(resolved.entry.id)
  return community
    ? { kind: "community", id, version, repo: resolved.entry.repo }
    : { kind: "official", id, version, resolved }
}

export async function checkGithubPluginUpdates(installed: InstalledModule[]) {
  const github = installed.filter((plugin) => plugin.source.startsWith("github:"))
  const appVersion = github.length > 0 ? await getCurrentAppVersion() : ""
  const results = await Promise.all(
    github.map(async (plugin) => {
      const id = toCanonicalModuleId(plugin.id)
      try {
        const resolved = await resolveCommunityGithubPlugin(
          plugin.source.slice("github:".length),
          appVersion,
        )
        if (!resolved.ok) {
          if (resolved.errorCode === "INCOMPATIBLE_VERSION") return null
          logger.info("modules.plugin_update_check_failed", { code: resolved.errorCode })
          return false
        }
        if (toCanonicalModuleId(resolved.manifest.id) !== id) {
          logger.info("modules.plugin_update_check_failed", { code: "PLUGIN_ID_MISMATCH" })
          return false
        }
        const { version } = resolved.selectedVersion
        if (!isNewerPluginVersion(version, plugin.activeVersion)) return null
        return { kind: "community", id, repo: resolved.repo, version } satisfies PluginUpdate
      } catch (failure) {
        logger.info("modules.plugin_update_check_failed", { errorType: errorType(failure) })
        return false
      }
    }),
  )
  return {
    updates: results.filter((result): result is CommunityPluginUpdate => Boolean(result)),
    incomplete: results.includes(false),
  }
}

type PluginUpdateOutcome =
  | { ok: true; version: string; community?: CommunityInstallResult }
  | { ok: false; errorText: string }

/** Shared by Browse, plugin details, and the startup updater. */
export async function applyPluginUpdate(
  update: PluginUpdate,
  automatic = false,
): Promise<PluginUpdateOutcome> {
  if (update.kind === "official") {
    const outcome = await installPluginPackage(update.id, { resolved: update.resolved, automatic })
    return outcome.ok ? { ok: true, version: outcome.installedVersion ?? update.version } : outcome
  }
  try {
    const outcome = await installCommunityPluginFromGithub(
      update.repo,
      update.version,
      update.id,
      automatic,
    )
    return outcome.ok
      ? { ok: true, version: outcome.installed.version, community: outcome.installed }
      : { ok: false, errorText: reportInstallFailure(outcome.errorCode, outcome.detail) }
  } catch (failure) {
    return { ok: false, errorText: reportInstallFailure(failure) }
  }
}
