import * as pluginPort from "@/lib/storage/plugin-port"
import {
  type CommunityInstallResult,
  type CommunityPluginPreview,
  type PluginPackageError,
} from "@/lib/storage/plugin-port"
import { confirm } from "@/lib/confirm"
import { confirmations } from "@/lib/confirmations"
import { errorType, logger } from "@/lib/logger"
import { isTauri } from "@/lib/storage"
import { updateGlobalModulesRegistry } from "../global-registry"
import { toCanonicalModuleId, type InstalledModule } from "../types"
import type { InstallErrorCode } from "./types"

export type CommunityInspectOutcome =
  | { ok: true; preview: CommunityPluginPreview }
  | { ok: false; errorCode: InstallErrorCode; detail: string }

export type CommunityInstallOutcome =
  | { ok: true; installed: CommunityInstallResult }
  | { ok: false; errorCode: InstallErrorCode; detail: string }

function toErrorCode(error: PluginPackageError): InstallErrorCode {
  return error.code as InstallErrorCode
}

/**
 * Installs, and when the package asks for permissions nobody approved yet, names exactly those and
 * tries once more. An automatic update never asks: it stays available for a manual update.
 */
async function installWithApproval(
  install: (approved: string[]) => ReturnType<typeof pluginPort.installCommunityPluginFile>,
  automatic = false,
): ReturnType<typeof pluginPort.installCommunityPluginFile> {
  const first = await install([])
  if (first.status !== "error" || first.error.code !== "PERMISSIONS_NOT_APPROVED" || automatic) {
    return first
  }
  const { permissions = [], pluginName } = first.error
  if (
    !(await confirm(confirmations.allowPluginPermissions({ name: pluginName ?? "", permissions })))
  )
    return first
  return install(permissions)
}

async function recordCommunityInstall(
  installed: CommunityInstallResult,
  automatic = false,
): Promise<void> {
  const canonicalId = toCanonicalModuleId(installed.moduleId)
  const trust = installed.trust === "official" ? "official" : "community"
  const source: InstalledModule["source"] =
    installed.source === "zip" ||
    installed.source === "amby-pkg" ||
    installed.source === "catalog" ||
    installed.source.startsWith("github:")
      ? (installed.source as InstalledModule["source"])
      : "sideload"

  await updateGlobalModulesRegistry((registry) => {
    registry.installed[canonicalId] = {
      id: canonicalId,
      version: installed.version,
      activeVersion: installed.version,
      signatureStatus: trust === "official" ? "signed" : "unsigned",
      source,
      trust,
      name: installed.name,
      author: installed.author,
      description: installed.description,
      ...(installed.authorUrl ? { authorUrl: installed.authorUrl } : {}),
      installedAt: Date.now(),
      lastUsedAt: Date.now(),
    }
    if (registry.uninstalled) {
      registry.uninstalled = registry.uninstalled.filter((id) => id !== canonicalId)
    }
  })

  try {
    const { moduleHost } = await import("../host/module-host")
    moduleHost.quarantine.releaseFromQuarantine(canonicalId)
    await moduleHost.refreshInstalledModule(canonicalId, { deferActiveReload: automatic })
  } catch (err) {
    // Reload errors are recorded by ModuleHost itself; the installed files stay published on disk.
    logger.warn("modules.plugin_change_failed", { errorType: errorType(err) })
  }
}

/** Opens the native file dialog restricted to `.zip` and `.amby-pkg` plugin packages. */
export async function pickPluginPackageFile(): Promise<string | null> {
  if (!isTauri()) return null
  const res = await pluginPort.pickPluginPackageFile()
  if (res.status === "error") {
    throw new Error(res.error)
  }
  return res.data
}

/** Inspects a user-picked `.zip` or `.amby-pkg` file via Rust without installing it. */
export async function inspectCommunityPluginFile(path: string): Promise<CommunityInspectOutcome> {
  if (!isTauri()) {
    return {
      ok: false,
      errorCode: "STAGING_FAILED",
      detail: "Local plugin file inspection requires the desktop app",
    }
  }
  const res = await pluginPort.inspectCommunityPluginFile(path)
  if (res.status === "error") {
    return {
      ok: false,
      errorCode: toErrorCode(res.error),
      detail: res.error.detail,
    }
  }
  return { ok: true, preview: res.data }
}

/** Validates, checksums, and atomically publishes a user-picked `.zip` or `.amby-pkg` plugin. */
export async function installCommunityPluginFile(path: string): Promise<CommunityInstallOutcome> {
  if (!isTauri()) {
    return {
      ok: false,
      errorCode: "STAGING_FAILED",
      detail: "Local plugin file installation requires the desktop app",
    }
  }
  const res = await installWithApproval((approved) =>
    pluginPort.installCommunityPluginFile(path, approved),
  )
  if (res.status === "error") {
    return {
      ok: false,
      errorCode: toErrorCode(res.error),
      detail: res.error.detail,
    }
  }
  await recordCommunityInstall(res.data)
  return { ok: true, installed: res.data }
}

/** Downloads release assets (`manifest.json`, `main.js`, optional `styles.css`) from GitHub and installs atomically. */
export async function installCommunityPluginFromGithub(
  repo: string,
  version: string,
  expectedModuleId?: string,
  automatic = false,
): Promise<CommunityInstallOutcome> {
  if (!isTauri()) {
    return {
      ok: false,
      errorCode: "STAGING_FAILED",
      detail: "GitHub plugin installation requires the desktop app",
    }
  }
  const res = await installWithApproval(
    (approved) =>
      pluginPort.installCommunityPluginFromGithub(
        repo,
        version,
        expectedModuleId ?? null,
        automatic,
        approved,
      ),
    automatic,
  )
  if (res.status === "error") {
    return {
      ok: false,
      errorCode: toErrorCode(res.error),
      detail: res.error.detail,
    }
  }
  await recordCommunityInstall(res.data, automatic)
  return { ok: true, installed: res.data }
}
