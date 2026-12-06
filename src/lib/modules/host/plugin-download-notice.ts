import packageJson from "../../../../package.json"
import { findModule } from "@/components/workspace/modules"
import {
  useAppNoticesStore,
  type AppNotice,
} from "@/components/workspace/notices/use-app-notices-store"
import { installPluginPackage } from "@/components/workspace/settings/use-module-install-flow"
import i18n from "@/lib/i18n"
import { logger } from "@/lib/logger"
import { isPackagedPluginInstall } from "../package-manager/controls"
import { toCanonicalModuleId } from "../types"

const DISMISSED_VERSION_KEY_PREFIX = "amby:plugin-download-notice-dismissed:"

/** Tracks which plugins have already posted a download notice during this app session. */
const notifiedInSession = new Set<string>()

export function pluginDownloadNoticeId(moduleId: string): string {
  return `plugin-needs-download:${toCanonicalModuleId(moduleId)}`
}

function dismissedVersionKey(canonicalId: string): string {
  return `${DISMISSED_VERSION_KEY_PREFIX}${canonicalId}`
}

function readDismissedVersion(canonicalId: string): string | null {
  try {
    return typeof localStorage !== "undefined"
      ? localStorage.getItem(dismissedVersionKey(canonicalId))
      : null
  } catch {
    // Storage unavailable in restricted environments: treat as not dismissed.
    return null
  }
}

function writeDismissedVersion(canonicalId: string, appVersion: string): void {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(dismissedVersionKey(canonicalId), appVersion)
    }
  } catch {
    // Dismissal persistence is best effort in restricted environments; session guard still holds.
  }
}

function pluginDisplayName(canonicalId: string): string {
  const mod = findModule(canonicalId)
  return mod ? i18n.t(mod.labelKey) : canonicalId
}

export interface PluginDownloadNoticeOptions {
  appVersion?: string
  /** Called after the package downloads and publishes so the workspace can activate it. */
  onInstalled?: () => Promise<void> | void
}

/**
 * Posts at most one `warning` notice per app session when a packaged build opens a workspace
 * whose user previously enabled a plugin that now needs to be downloaded.
 *
 * Dismissing the notice suppresses it until the next app version. Never posts in dev builds.
 */
export function maybeNotifyPluginNeedsDownload(
  moduleId: string,
  options: PluginDownloadNoticeOptions = {},
): boolean {
  if (!isPackagedPluginInstall()) return false
  const canonicalId = toCanonicalModuleId(moduleId)
  const appVersion = options.appVersion ?? packageJson.version
  if (notifiedInSession.has(canonicalId)) return false
  if (readDismissedVersion(canonicalId) === appVersion) return false

  notifiedInSession.add(canonicalId)
  const id = pluginDownloadNoticeId(canonicalId)

  const buildNotice = (busy: boolean, lineKey: string): AppNotice => ({
    id,
    level: "warning",
    titleKey: "notices.app.pluginNeedsDownload.title",
    params: { name: pluginDisplayName(canonicalId) },
    lineKey,
    onDismiss: () => {
      writeDismissedVersion(canonicalId, appVersion)
    },
    action: {
      labelKey: "notices.app.pluginNeedsDownload.action",
      busy,
      run: async () => {
        useAppNoticesStore
          .getState()
          .post(buildNotice(true, "notices.app.pluginNeedsDownload.line"))
        const outcome = await installPluginPackage(canonicalId)
        if (!outcome.ok) {
          logger.warn("modules.plugin_download_notice_failed", { moduleId: canonicalId })
          useAppNoticesStore
            .getState()
            .post(buildNotice(false, "notices.app.pluginNeedsDownload.failedLine"))
          return
        }
        useAppNoticesStore.getState().dismiss(id)
        await options.onInstalled?.()
      },
    },
  })

  useAppNoticesStore.getState().post(buildNotice(false, "notices.app.pluginNeedsDownload.line"))
  return true
}

/** Clears an active download notice (e.g. after the plugin is downloaded from Settings). */
export function dismissPluginDownloadNotice(moduleId: string): void {
  useAppNoticesStore.getState().dismiss(pluginDownloadNoticeId(moduleId))
}

/** Test-only helper to simulate a fresh app session. */
export function resetPluginDownloadNoticeSessionForTest(): void {
  notifiedInSession.clear()
}
