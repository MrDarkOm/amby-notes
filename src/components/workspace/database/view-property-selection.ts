import type { DatabasePropertySummary } from "@/lib/storage"

// Layouts whose readers of `row.valuesJson` are all accounted for below. Any other layout
// keeps full rows, because an unknown consumer could read a value that was not loaded.
const TRACED_LAYOUTS = new Set(["table", "list", "gallery", "board", "chart"])

export interface ViewPropertySelectionInput {
  layout: string | undefined
  properties: DatabasePropertySummary[]
  hiddenIds: ReadonlySet<string>
  groupFieldId?: string | null
  boardGroupId?: string | null
  chartCategoryId?: string | null
  cardFieldIds?: string[] | null
  coverVisible: boolean
}

/**
 * The property values the current layout reads: sorted unique IDs, or `undefined` for full
 * rows (an untraced layout, or when the selection would be every property anyway).
 *
 * Readers: table cells and column widths (visible), cards and list columns (visible /
 * card fields), board lanes and chart (own queries; group and category kept), gallery
 * covers (`resolveGalleryPreview` scans every files value), relation titles (visible
 * relations only), peek and the row menu (load the full row themselves).
 */
export function selectViewPropertyIds({
  layout,
  properties,
  hiddenIds,
  groupFieldId,
  boardGroupId,
  chartCategoryId,
  cardFieldIds,
  coverVisible,
}: ViewPropertySelectionInput): string[] | undefined {
  if (!layout || !TRACED_LAYOUTS.has(layout) || properties.length === 0) return undefined
  const wanted = new Set<string>()
  for (const property of properties) {
    if (!hiddenIds.has(property.propertyId)) wanted.add(property.propertyId)
    if (layout === "gallery" && coverVisible && property.propertyType === "files") {
      wanted.add(property.propertyId)
    }
  }
  for (const id of [groupFieldId, boardGroupId, chartCategoryId, ...(cardFieldIds ?? [])]) {
    if (id) wanted.add(id)
  }
  const known = new Set(properties.map((property) => property.propertyId))
  const ids = [...wanted].filter((id) => known.has(id)).sort()
  return ids.length >= properties.length ? undefined : ids
}
