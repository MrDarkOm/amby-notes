import * as updaterPort from "@/lib/storage/updater-port"
import { useEffect, useState } from "react"
import { listen } from "@tauri-apps/api/event"
import { adoptAsyncDisposer } from "@/lib/async-disposable"
import { errorType, logger } from "@/lib/logger"
import { isTauri } from "@/lib/storage"

export function useDevUpdatesLaunch(): boolean {
  const [enabled, setEnabled] = useState(false)

  useEffect(() => {
    if (!isTauri()) return
    let active = true
    const refresh = () => {
      if (!active) return
      void updaterPort
        .devUpdatesLaunchEnabled()
        .then((value) => {
          if (active && value) setEnabled(true)
        })
        .catch((error) =>
          logger.warn("updater.dev_launch_flag_failed", { errorType: errorType(error) }),
        )
    }

    // Register before reading the flag so a concurrent second launch cannot be missed.
    const dispose = adoptAsyncDisposer(
      listen("amby:dev-updates-launch", refresh).finally(refresh),
      (error) => logger.warn("updater.dev_launch_flag_failed", { errorType: errorType(error) }),
    )
    return () => {
      active = false
      dispose()
    }
  }, [])

  return enabled
}
