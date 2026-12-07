/**
 * Development / test source-loading seam for the Creative Workshop plugin.
 *
 * In `npm run dev`, `npm run tauri dev`, and Vitest, the Workshop loads lazily from source
 * when `ModuleHost.loadInstalledModule("amby.creative")` runs (breaking any circular import
 * cycle between `@amby/plugin-api` and the plugin sources).
 * In packaged builds (`vite build`), `vite.config.ts` replaces this module with a null virtual
 * stub so zero Workshop code is pulled into `dist/`.
 */
import type { ModuleDefinition } from "./sdk"

export async function loadDevCreativeModuleDefinition(): Promise<ModuleDefinition | null> {
  const mod = await import("@/components/workspace/creative/creative-module")
  return mod.CREATIVE_MODULE_DEFINITION
}
