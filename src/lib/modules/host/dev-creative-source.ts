/**
 * Development source-loading seam for the external Creative Workshop plugin repository
 * (`MrDarkOm/AmbyNotes-CreativeWorkshop`).
 *
 * In `npm run dev` and `npm run tauri dev`, `vite.config.ts` resolves `virtual:amby-dev-creative`
 * to `$AMBY_CREATIVE_DIR/src/creative-module.tsx` (default `../AmbyNotes-CreativeWorkshop`) when
 * a local plugin checkout is present, or to a null stub when absent.
 * In packaged builds (`vite build`) and app Vitest runs, this module always returns `null` so
 * zero Workshop code enters the app bundle or app unit tests.
 */
import type { ModuleDefinition } from "./sdk"

export async function loadDevCreativeModuleDefinition(): Promise<ModuleDefinition | null> {
  const mod = await import("virtual:amby-dev-creative")
  return mod.CREATIVE_MODULE_DEFINITION ?? null
}
