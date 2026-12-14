import { useEffect } from "react"
import { listen } from "@tauri-apps/api/event"
import { adoptAsyncDisposer } from "@/lib/async-disposable"
import { errorType, logger } from "@/lib/logger"
import { refreshIconsFavorites } from "./use-view-state-store"

export function useIconsFavorites(
  vault: string | null,
  generation: number | null,
  desktop: boolean,
): void {
  useEffect(() => {
    if (!vault || generation === null) return
    if (!desktop) {
      void refreshIconsFavorites()
      return
    }
    let disposed = false
    const refresh = () => {
      if (!disposed) void refreshIconsFavorites()
    }
    const unsubscribe = adoptAsyncDisposer(
      listen<number>("amby:icons-favorites-changed", ({ payload }) => {
        if (payload === generation) refresh()
      }).then((unlisten) => {
        refresh()
        return unlisten
      }),
      (error) => {
        logger.warn("icons_favorites.listen_failed", { errorType: errorType(error) })
        refresh()
      },
    )
    return () => {
      disposed = true
      unsubscribe()
    }
  }, [desktop, generation, vault])
}
