import type { ModuleDefinition } from "@/lib/modules/host"
import { isModuleSupported } from "@/lib/modules/catalog"

let disposeActiveModule: (() => Promise<void>) | undefined

/**
 * Built-in browser module (`amby.browser`): lazily loads the web tab surface and native view
 * session manager only when enabled in the desktop main window on macOS or Windows.
 */
export const BROWSER_MODULE_DEFINITION: ModuleDefinition = {
  manifest: {
    formatVersion: 1,
    id: "amby.browser",
    name: "Browser",
    version: "1.0.0",
    publisher: "Amby",
    kind: "official",
    minAppVersion: "0.1.9",
    permissions: ["workspace.tabs", "network"],
    contributions: {},
  },
  activate: async (api) => {
    if (!api.context.vault || !isModuleSupported("browser")) return
    const { installWebTabModule } = await import("./web-tab-tab")
    disposeActiveModule = await installWebTabModule(api)
  },
  deactivate: async () => {
    const dispose = disposeActiveModule
    disposeActiveModule = undefined
    await dispose?.()
  },
}
