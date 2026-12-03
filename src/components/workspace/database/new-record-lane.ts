import { EMPTY_BOARD_LANE } from "./layouts/board-model"

/**
 * The lane a page is created in, as the creation request carries it: the group property's option
 * (absent for the "No value" lane, which clears a value the template or the database's default
 * would give). The backend writes it together with the note, so the page never exists half-placed
 * and one history step covers the whole creation (Undo removes the page, not just its value).
 * A property that has no lanes gives none.
 */
export function newRecordLane(
  groupProperty: { propertyId: string; propertyType: string } | undefined,
  laneKey: string | null | undefined,
): { propertyId: string; optionId?: string } | undefined {
  if (!groupProperty || !laneKey) return undefined
  if (groupProperty.propertyType !== "select" && groupProperty.propertyType !== "status") {
    return undefined
  }
  return laneKey === EMPTY_BOARD_LANE
    ? { propertyId: groupProperty.propertyId }
    : { propertyId: groupProperty.propertyId, optionId: laneKey }
}
