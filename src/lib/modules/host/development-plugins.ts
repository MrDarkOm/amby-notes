import { adoptAsyncDisposer } from "@/lib/async-disposable"
import { errorType, logger } from "@/lib/logger"
import {
  developmentPluginsSupported,
  listDevelopmentPlugins,
  onDevelopmentPluginsChanged,
  readDevelopmentPlugin,
} from "@/lib/storage"
import type { ModuleHost } from "./module-host"

/** Follow the native list in the workspace renderer, independently of the Settings window. */
export function observeDevelopmentPlugins(host: ModuleHost): {
  ready: Promise<void>
  dispose: () => void
} {
  if (!developmentPluginsSupported()) return { ready: Promise.resolve(), dispose: () => {} }

  let stopped = false
  let queue: Promise<void> | null = null
  let pending = false
  const reloadIds = new Set<string>()
  const logFailure = (error: unknown) => {
    logger.warn("modules.development_plugins_sync_failed", { errorType: errorType(error) })
  }

  const sync = async () => {
    while (pending && !stopped) {
      const ids = new Set(reloadIds)
      reloadIds.clear()
      pending = false
      const snapshot = await listDevelopmentPlugins().catch((error: unknown) => {
        logFailure(error)
        return { enabled: false, plugins: [] }
      })
      if (!stopped) {
        await host.syncDevelopmentPlugins(
          snapshot.enabled ? snapshot.plugins : [],
          readDevelopmentPlugin,
          ids,
        )
      }
    }
  }

  const refresh = (id: string | null) => {
    if (stopped) return Promise.resolve()
    pending = true
    if (id) reloadIds.add(id)
    queue ??= sync()
      .catch(logFailure)
      .finally(() => {
        queue = null
      })
    return queue
  }

  const subscription = onDevelopmentPluginsChanged((id) => void refresh(id))
  const unlisten = adoptAsyncDisposer(subscription)
  return {
    ready: subscription.then(
      () => refresh(null),
      (error: unknown) => {
        logFailure(error)
        return refresh(null)
      },
    ),
    dispose: () => {
      stopped = true
      unlisten()
    },
  }
}
