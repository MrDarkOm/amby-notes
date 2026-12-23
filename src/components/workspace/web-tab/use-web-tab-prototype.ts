import * as React from "react"
import { isTauri } from "@/lib/storage"
import { adoptAsyncDisposer } from "@/lib/async-disposable"
import { webTabSupported } from "./web-tab"

/** Loads the prototype in a development build only; a release build holds none of it. */
export function useWebTabPrototype(mainWindow: boolean): void {
  React.useEffect(() => {
    if (!import.meta.env.DEV) return
    if (!mainWindow || !isTauri() || !webTabSupported(navigator.platform)) return
    return adoptAsyncDisposer(
      import("./web-tab-tab").then((module) => module.installWebTabPrototype()),
    )
  }, [mainWindow])
}
