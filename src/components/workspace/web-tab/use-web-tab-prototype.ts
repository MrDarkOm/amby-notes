import * as React from "react"
import { isTauri } from "@/lib/storage"
import { webTabSupported } from "./web-tab"

/** Loads the prototype in a development build only; a release build holds none of it. */
export function useWebTabPrototype(mainWindow: boolean): void {
  React.useEffect(() => {
    if (!import.meta.env.DEV) return
    if (!mainWindow || !isTauri() || !webTabSupported(navigator.platform)) return
    // Install only while the effect is alive: a cancelled run that installed and then
    // disposed would remove the command of the run that replaced it.
    let cancelled = false
    let dispose: (() => void) | undefined
    void import("./web-tab-tab").then((module) => {
      if (!cancelled) dispose = module.installWebTabPrototype()
    })
    return () => {
      cancelled = true
      dispose?.()
    }
  }, [mainWindow])
}
