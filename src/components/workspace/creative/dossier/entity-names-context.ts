import { createContext } from "react"
import type { EntityNames } from "./entity-names"

/** Provided by `DossierFrame` for a story's text page; `EntityNamesBridge` reads it in the editor. */
export const EntityNamesContext = createContext<EntityNames | null>(null)
