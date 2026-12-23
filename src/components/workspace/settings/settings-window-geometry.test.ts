import { describe, expect, it } from "vitest"
import {
  DEFAULT_SETTINGS_WINDOW_GEOMETRY,
  clampSettingsWindow,
  normalizeSettingsWindowGeometry,
  resizeSettingsWindow,
} from "./settings-window-geometry"

const viewport = { width: 1440, height: 900 }

describe("Settings window geometry", () => {
  it("centers the first open and clamps a saved rectangle to a smaller viewport", () => {
    expect(clampSettingsWindow(DEFAULT_SETTINGS_WINDOW_GEOMETRY, viewport)).toEqual({
      x: 208,
      y: 90,
      width: 1024,
      height: 720,
    })
    expect(
      clampSettingsWindow(
        { x: -300, y: 1200, width: 1024, height: 720 },
        { width: 620, height: 400 },
      ),
    ).toEqual({
      x: 8,
      y: 8,
      width: 604,
      height: 384,
    })
  })

  it("keeps the opposite edges fixed when resizing the top-left corner", () => {
    const rect = { x: 208, y: 90, width: 1024, height: 720 }
    expect(resizeSettingsWindow(rect, "nw", 900, 600, viewport)).toEqual({
      x: 552,
      y: 330,
      width: 680,
      height: 480,
    })
    expect(resizeSettingsWindow(rect, "nw", -1000, -1000, viewport)).toEqual({
      x: 8,
      y: 8,
      width: 1224,
      height: 802,
    })
  })

  it("preserves the restore rectangle while maximized and rejects corrupt values", () => {
    const saved = normalizeSettingsWindowGeometry({
      x: 500,
      y: 60,
      width: 700,
      height: 550,
      maximized: true,
    })
    expect(clampSettingsWindow(saved, viewport, saved.maximized)).toEqual({
      x: 8,
      y: 8,
      width: 1424,
      height: 884,
    })
    expect(clampSettingsWindow(saved, viewport)).toEqual({ x: 500, y: 60, width: 700, height: 550 })
    expect(
      normalizeSettingsWindowGeometry({ width: NaN, height: -12, x: Infinity, maximized: "true" }),
    ).toEqual(DEFAULT_SETTINGS_WINDOW_GEOMETRY)
  })

  it("stays below a top strip such as the macOS traffic lights", () => {
    const viewport = { width: 1440, height: 900, top: 44 }
    expect(clampSettingsWindow({ x: 0, y: 0, width: 700, height: 550 }, viewport, true)).toEqual({
      x: 8,
      y: 52,
      width: 1424,
      height: 840,
    })
    expect(clampSettingsWindow({ x: 0, y: 0, width: 700, height: 550 }, viewport)).toEqual({
      x: 8,
      y: 52,
      width: 700,
      height: 550,
    })
    expect(
      resizeSettingsWindow({ x: 8, y: 52, width: 700, height: 550 }, "n", 0, -40, viewport),
    ).toMatchObject({ y: 52, height: 550 })
  })
})
