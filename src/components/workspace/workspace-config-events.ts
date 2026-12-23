import { isTauri } from "@tauri-apps/api/core"
import { listen } from "@tauri-apps/api/event"
import { adoptAsyncDisposer } from "@/lib/async-disposable"
import { errorType, logger } from "@/lib/logger"
import { useVaultStore } from "./use-vault-store"

export function onWorkspaceConfigChanged(reload: () => Promise<void>): () => void {
  if (!isTauri()) return () => undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  const stop = adoptAsyncDisposer(
    listen<number>("workspace:config-changed", ({ payload }) => {
      if (payload !== useVaultStore.getState().backendGeneration) return
      clearTimeout(timer)
      timer = setTimeout(() => {
        if (payload !== useVaultStore.getState().backendGeneration) return
        void reload().catch((error) =>
          logger.warn("workspace_config.reload_failed", { errorType: errorType(error) }),
        )
      }, 100)
    }),
  )
  return () => {
    clearTimeout(timer)
    stop()
  }
}

export function onPresetMigrationRequested(
  migrate: (generation: number) => Promise<void>,
): () => void {
  if (!isTauri()) return () => undefined
  return adoptAsyncDisposer(
    listen<number>("workspace:preset-migration-requested", ({ payload }) => {
      if (payload !== useVaultStore.getState().backendGeneration) return
      void migrate(payload).catch((error) =>
        logger.warn("workspace_config.migration_request_failed", { errorType: errorType(error) }),
      )
    }),
  )
}
