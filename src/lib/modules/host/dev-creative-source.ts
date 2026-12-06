/**
 * Development / test source-loading seam for the Creative Workshop plugin.
 *
 * In `npm run dev`, `npm run tauri dev`, and Vitest, the Workshop loads directly from source.
 * In packaged builds (`vite build`), `vite.config.ts` replaces this module with a null virtual
 * stub so zero Workshop code is pulled into `dist/`.
 */
import { CREATIVE_MODULE_DEFINITION } from "@/components/workspace/creative/creative-module"
import type { ModuleDefinition } from "./sdk"

export const DEV_CREATIVE_MODULE_DEFINITION: ModuleDefinition | null = CREATIVE_MODULE_DEFINITION
