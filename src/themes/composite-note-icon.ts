import { createLucideIcon } from "lucide-react"

/**
 * A bundle: one sheet with two section tabs along its edge. It is drawn at 16 px in the tree,
 * where every 24-unit detail is two thirds of a pixel wide: the ribbon bookmark it once had
 * blurred into the lines on Windows at 125–150% scaling, so it keeps only shapes that stay
 * apart there — whole-unit coordinates and at least three units between strokes.
 */
export const CompositeNoteIcon = createLucideIcon({
  name: "composite-note",
  size: 24,
  node: [
    ["rect", { x: "3", y: "3", width: "14", height: "18", rx: "2", key: "sheet" }],
    [
      "path",
      {
        d: "M17 6h3a1 1 0 0 1 1 1v3a1 1 0 0 1-1 1h-3M17 13h3a1 1 0 0 1 1 1v3a1 1 0 0 1-1 1h-3",
        key: "tabs",
      },
    ],
    ["path", { d: "M7 9h6M7 14h4", key: "lines" }],
  ],
})
