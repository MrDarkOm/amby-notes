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

export interface DevCreativeSource {
  definition: ModuleDefinition
  styleSource: string | null
}

export async function loadDevCreativeSource(): Promise<DevCreativeSource | null> {
  const mod = await import("virtual:amby-dev-creative")
  if (!mod.CREATIVE_MODULE_DEFINITION) return null
  const styleMod = await import("virtual:amby-dev-creative-style")
  const styleSource =
    typeof styleMod.default === "string" && styleMod.default.trim().length > 0
      ? styleMod.default
      : null
  return {
    definition: mod.CREATIVE_MODULE_DEFINITION,
    styleSource,
  }
}

export async function loadDevCreativeModuleDefinition(): Promise<ModuleDefinition | null> {
  const loaded = await loadDevCreativeSource()
  return loaded?.definition ?? null
}
