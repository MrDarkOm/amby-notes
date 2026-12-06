/**
 * Development / test source-loading seam for the Creative Workshop plugin.
 *
 * In `npm run dev`, `npm run tauri dev`, and Vitest, the Workshop loads directly from source.
 * In packaged builds (`vite build`), `vite.config.ts` replaces this module with a null virtual
 * stub so zero Workshop UI is pulled into `dist/`.
 */
import * as React from "react"
import { CREATIVE_MODULE_DEFINITION } from "@/components/workspace/creative/creative-module"
import { CreativePanel } from "@/components/workspace/creative/creative-panel"
import { CreativeSettings } from "@/components/workspace/creative/creative-settings"
import { CreativeNoteProvider } from "@/components/workspace/creative/dossier/creative-note-provider"
import { DossierFrame } from "@/components/workspace/creative/dossier/dossier-frame"
import { CreativeNoteTrail } from "@/components/workspace/creative/note-trail-header"
import type { CreativeSurfaces } from "./creative-surfaces"
import type { ModuleDefinition } from "./sdk"

const LazyProjectPage = React.lazy(() =>
  import("@/components/workspace/creative/project-page").then((m) => ({ default: m.ProjectPage })),
)

export const DEV_CREATIVE_MODULE_DEFINITION: ModuleDefinition | null = CREATIVE_MODULE_DEFINITION

export const DEV_CREATIVE_SURFACES: CreativeSurfaces | null = {
  CreativePanel,
  CreativeSettings,
  ProjectPage: LazyProjectPage,
  DossierFrame,
  CreativeNoteTrail,
  CreativeNoteProvider,
}
