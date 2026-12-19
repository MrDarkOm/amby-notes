/**
 * Lazily loaded Lucide SVG node catalog (derived from lucide-react v1.67.0, ISC license).
 * Kept outside node_modules/lucide-react so Vite emits it as a single deferred chunk rather
 * than pulling all 2,019 icon modules into the static vendor-ui chunk.
 */
import { createLucideIcon, type LucideIcon, type LucideIconNode } from "lucide-react"

import { LUCIDE_CATALOG_JSON } from "./lucide-catalog-data"

type RawSvgNode = [tag: string, attrs: Record<string, string | number>]
type RawCatalogEntry =
  | RawSvgNode[]
  | [canonicalName: string, nodes: RawSvgNode[]]
  | [canonicalName: string, nodes: RawSvgNode[], aliases: string[]]

const entries = JSON.parse(LUCIDE_CATALOG_JSON) as Record<string, RawCatalogEntry>
const iconCache = new Map<string, LucideIcon>()

function decodeEntry(savedName: string, entry: RawCatalogEntry): LucideIcon {
  const hasMetadata = typeof entry[0] === "string"
  const canonicalName = hasMetadata ? (entry[0] as string) : savedName
  const rawNodes = (hasMetadata ? entry[1] : entry) as RawSvgNode[]
  const aliases = hasMetadata && entry.length === 3 ? (entry[2] as string[]) : undefined
  const iconNode: LucideIconNode[] = rawNodes.map(([tag, attrs], index) => [
    tag,
    { ...attrs, key: String(index) },
  ])
  return createLucideIcon(canonicalName, iconNode, aliases)
}

export interface IconCatalog {
  get(name: string): LucideIcon | undefined
}

export const LUCIDE_ICON_CATALOG: IconCatalog = {
  get(name: string): LucideIcon | undefined {
    const cached = iconCache.get(name)
    if (cached) return cached
    if (!Object.prototype.hasOwnProperty.call(entries, name)) return undefined
    const icon = decodeEntry(name, entries[name])
    iconCache.set(name, icon)
    return icon
  },
}
