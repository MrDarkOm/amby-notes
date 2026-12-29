/** How far a panel stays from the edge of the window. */
export const EDGE = 8

/** Which side of an anchor has room, and how tall the panel may be there. */
export function fitVertically(
  anchor: { top: number; bottom: number },
  height: number,
  gap: number,
  windowHeight: number,
): { side: "top" | "bottom"; room: number } {
  const below = windowHeight - EDGE - anchor.bottom - gap
  const above = anchor.top - EDGE - gap
  const side = height > below && above > below ? "top" : "bottom"
  return { side, room: Math.max(0, side === "top" ? above : below) }
}
