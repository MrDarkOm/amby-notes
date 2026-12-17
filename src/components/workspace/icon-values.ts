import type { LucideIcon } from "lucide-react"

import type { IconCatalog } from "./icons/lucide-catalog"
import { LUCIDE_ICON_NAME_SET, LUCIDE_ICON_NAMES } from "./icons/lucide-names"

export type { IconCatalog }

export const ICON_VALUE_PREFIX = "amby-icon:"

/** Sorted names of the complete Lucide library, kept separate from component imports. */
export const PICKER_ICON_NAMES: readonly string[] = LUCIDE_ICON_NAMES

let loadedCatalog: IconCatalog | null = null
let catalogPromise: Promise<IconCatalog> | null = null

export function getLoadedIconCatalog(): IconCatalog | null {
  return loadedCatalog
}

export function getLoadedIcon(name: string): LucideIcon | undefined {
  return loadedCatalog?.get(name)
}

export function loadIconCatalog(): Promise<IconCatalog> {
  if (loadedCatalog) return Promise.resolve(loadedCatalog)
  if (!catalogPromise) {
    catalogPromise = import("./icons/lucide-catalog").then(
      (mod) => {
        loadedCatalog = mod.LUCIDE_ICON_CATALOG
        return loadedCatalog
      },
      (error) => {
        catalogPromise = null
        throw error
      },
    )
  }
  return catalogPromise
}

export function makeIconValue(name: string, color: string) {
  return `${ICON_VALUE_PREFIX}${name}:${encodeURIComponent(color)}`
}

export interface ParsedIconValue {
  name: string
  color: string
  Icon?: LucideIcon
}

export function parseIconValue(value?: string): ParsedIconValue | null {
  if (!value?.startsWith(ICON_VALUE_PREFIX)) return null
  const payload = value.slice(ICON_VALUE_PREFIX.length)
  const separator = payload.indexOf(":")
  if (separator < 1) return null
  const name = payload.slice(0, separator)
  if (!LUCIDE_ICON_NAME_SET.has(name)) return null
  const encodedColor = payload.slice(separator + 1)
  // Damaged imported values must fall back, never throw while drawing the tree or picker.
  if (/%(?![\da-f]{2})/iu.test(encodedColor)) return null
  try {
    return {
      name,
      color: decodeURIComponent(encodedColor),
      Icon: getLoadedIcon(name),
    }
  } catch {
    // Syntactically valid escapes can still contain invalid UTF-8. No data is rewritten.
    return null
  }
}

export function isRichIconValue(value?: string) {
  return Boolean(
    value && (/^data:image\/(?:png|jpeg|webp|gif);base64,/u.test(value) || parseIconValue(value)),
  )
}
