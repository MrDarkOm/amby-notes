interface Size {
  width: number
  height: number
}

interface Position {
  x: number
  y: number
}

type Rectangle = Position & Size

export interface SettingsWindowGeometry extends Size {
  x: number | null
  y: number | null
  maximized: boolean
}

export type SettingsResizeEdge = "n" | "s" | "w" | "e" | "nw" | "ne" | "sw" | "se"

export const DEFAULT_SETTINGS_WINDOW_GEOMETRY: SettingsWindowGeometry = {
  x: null,
  y: null,
  width: 1024,
  height: 720,
  maximized: false,
}

const MARGIN = 8
const MIN_WIDTH = 680
const MIN_HEIGHT = 480
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

function finite(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? Math.round(value) : null
}

export function normalizeSettingsWindowGeometry(value: unknown): SettingsWindowGeometry {
  if (!value || typeof value !== "object") return DEFAULT_SETTINGS_WINDOW_GEOMETRY
  const saved = value as Partial<SettingsWindowGeometry>
  const width = finite(saved.width)
  const height = finite(saved.height)
  return {
    x: finite(saved.x),
    y: finite(saved.y),
    width: width && width > 0 ? width : DEFAULT_SETTINGS_WINDOW_GEOMETRY.width,
    height: height && height > 0 ? height : DEFAULT_SETTINGS_WINDOW_GEOMETRY.height,
    maximized: saved.maximized === true,
  }
}

/**
 * The area Settings may occupy. `top` keeps it below a strip the window draws over the page, such
 * as the macOS traffic lights, so they never sit on top of the Settings controls.
 */
export interface SettingsViewport extends Size {
  top?: number
}

function windowBounds(viewport: SettingsViewport) {
  const top = Math.max(0, Math.min(viewport.top ?? 0, viewport.height - 1))
  const available = viewport.height - top
  const x = Math.min(MARGIN, Math.max(0, Math.floor((viewport.width - 1) / 2)))
  const y = Math.min(MARGIN, Math.max(0, Math.floor((available - 1) / 2)))
  return {
    x,
    y: top + y,
    width: Math.max(1, viewport.width - 2 * x),
    height: Math.max(1, available - 2 * y),
  }
}

export function clampSettingsWindow(
  rect: Size & { x: number | null; y: number | null },
  viewport: SettingsViewport,
  maximized = false,
): Rectangle {
  const bounds = windowBounds(viewport)
  if (maximized) return bounds
  const width = clamp(rect.width, Math.min(MIN_WIDTH, bounds.width), bounds.width)
  const height = clamp(rect.height, Math.min(MIN_HEIGHT, bounds.height), bounds.height)
  return {
    x: clamp(
      rect.x ?? Math.round((viewport.width - width) / 2),
      bounds.x,
      bounds.x + bounds.width - width,
    ),
    y: clamp(
      rect.y ?? Math.round(bounds.y + (bounds.height - height) / 2),
      bounds.y,
      bounds.y + bounds.height - height,
    ),
    width,
    height,
  }
}

export function resizeSettingsWindow(
  start: Rectangle,
  edge: SettingsResizeEdge,
  dx: number,
  dy: number,
  viewport: SettingsViewport,
): Rectangle {
  const rect = clampSettingsWindow(start, viewport)
  const bounds = windowBounds(viewport)
  const minWidth = Math.min(MIN_WIDTH, bounds.width)
  const minHeight = Math.min(MIN_HEIGHT, bounds.height)
  const right = rect.x + rect.width
  const bottom = rect.y + rect.height
  const x = edge.includes("w") ? clamp(rect.x + dx, bounds.x, right - minWidth) : rect.x
  const y = edge.includes("n") ? clamp(rect.y + dy, bounds.y, bottom - minHeight) : rect.y
  const newRight = edge.includes("e")
    ? clamp(right + dx, x + minWidth, bounds.x + bounds.width)
    : right
  const newBottom = edge.includes("s")
    ? clamp(bottom + dy, y + minHeight, bounds.y + bounds.height)
    : bottom
  return { x, y, width: newRight - x, height: newBottom - y }
}
