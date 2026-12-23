import { getCurrentAppVersion } from "@/lib/app-updater"
import { errorType, logger } from "@/lib/logger"
import { loadGlobalModulesRegistry } from "../global-registry"
import { isInstalledModuleReadyEntry } from "../plugin-state"
import { isBuiltinModuleId, toCanonicalModuleId } from "../types"
import { isPackagedPluginInstall } from "./controls"
import {
  applyPluginUpdate,
  checkGithubPluginUpdates,
  getStorePluginUpdate,
  type PluginUpdate,
} from "./plugin-updates"
import { loadResolvedStorePlugins } from "./registry"

type UpdatePreferences = {
  pluginAutoUpdate: boolean
  thirdPartyPluginsEnabled: boolean
}

type AutomaticUpdateOptions = {
  getPreferences: () => UpdatePreferences
  isDevelopmentPlugin: (id: string) => boolean
  prepare: (id: string) => Promise<void>
  check?: () => Promise<PluginUpdate[]>
  apply?: typeof applyPluginUpdate
}

async function checkAutomaticUpdates(options: AutomaticUpdateOptions): Promise<PluginUpdate[]> {
  const registry = await loadGlobalModulesRegistry()
  const installed = new Map(
    Object.values(registry.installed)
      .filter(
        (plugin) =>
          !isBuiltinModuleId(plugin.id) &&
          plugin.source !== "builtin" &&
          !options.isDevelopmentPlugin(plugin.id) &&
          isInstalledModuleReadyEntry(plugin.id, plugin),
      )
      .map((plugin) => [toCanonicalModuleId(plugin.id), plugin]),
  )
  const eligible = [...installed.values()]
  const [official, community] = await Promise.all([
    eligible.some((plugin) => plugin.trust !== "community" && !plugin.source.startsWith("github:"))
      ? getCurrentAppVersion().then((version) => loadResolvedStorePlugins(version))
      : null,
    options.getPreferences().thirdPartyPluginsEnabled ? checkGithubPluginUpdates(eligible) : null,
  ])
  const updates: PluginUpdate[] = [...(community?.updates ?? [])]
  for (const resolved of official?.plugins ?? []) {
    const plugin = installed.get(toCanonicalModuleId(resolved.entry.id))
    if (!plugin || plugin.trust === "community" || plugin.source.startsWith("github:")) continue
    const update = getStorePluginUpdate(resolved, plugin.activeVersion)
    if (update) updates.push(update)
  }
  return updates
}

export async function runAutomaticPluginUpdates(options: AutomaticUpdateOptions): Promise<void> {
  if (!options.getPreferences().pluginAutoUpdate) return

  try {
    const updates = await (options.check?.() ?? checkAutomaticUpdates(options))
    const canApply = (update: PluginUpdate) => {
      const prefs = options.getPreferences()
      return (
        prefs.pluginAutoUpdate &&
        !options.isDevelopmentPlugin(update.id) &&
        (update.kind === "official" || prefs.thirdPartyPluginsEnabled)
      )
    }
    for (const update of updates) {
      if (!canApply(update)) continue
      try {
        await options.prepare(update.id)
        if (canApply(update)) await (options.apply ?? applyPluginUpdate)(update, true)
      } catch (failure) {
        logger.info("modules.plugin_auto_update_failed", { errorType: errorType(failure) })
      }
    }
  } catch (failure) {
    logger.info("modules.plugin_update_check_failed", { errorType: errorType(failure) })
  }
}

let started = false

/** The workspace calls this after its module host is ready. A canceled timer can be rescheduled. */
export function scheduleAutomaticPluginUpdates(options: AutomaticUpdateOptions): () => void {
  if (started || !isPackagedPluginInstall() || !options.getPreferences().pluginAutoUpdate) {
    return () => {}
  }
  let cancelIdle = () => {}
  const run = () => {
    if (started || !options.getPreferences().pluginAutoUpdate) return
    started = true
    void runAutomaticPluginUpdates(options)
  }
  const timer = window.setTimeout(() => {
    if (typeof window.requestIdleCallback === "function") {
      const idle = window.requestIdleCallback(run, { timeout: 5000 })
      cancelIdle = () => window.cancelIdleCallback(idle)
    } else {
      run()
    }
  }, 3000)
  return () => {
    window.clearTimeout(timer)
    cancelIdle()
  }
}
