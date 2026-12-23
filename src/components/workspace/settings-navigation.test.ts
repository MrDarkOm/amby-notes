import { describe, expect, it } from "vitest"
import {
  SETTINGS_SECTION_IDS,
  settingsLabelKeyForActivityButton,
  settingsTargetForActivityButton,
} from "./settings-navigation"

describe("settingsTargetForActivityButton", () => {
  it("opens history directly in its module settings", () => {
    expect(settingsTargetForActivityButton("history")).toEqual({
      section: "modules",
      moduleId: "history",
    })
  })

  it("opens other module controls in their matching settings", () => {
    expect(settingsTargetForActivityButton("ai")).toEqual({ section: "modules", moduleId: "ai" })
    expect(settingsTargetForActivityButton("network")).toEqual({
      section: "modules",
      moduleId: "graph",
    })
  })

  it("opens both Workshop controls in Plugins after Modules", () => {
    expect(SETTINGS_SECTION_IDS[SETTINGS_SECTION_IDS.indexOf("modules") + 1]).toBe("plugins")
    for (const id of ["creative", "creativeTree"]) {
      expect(settingsTargetForActivityButton(id)).toEqual({
        section: "plugins",
        moduleId: "creative",
      })
    }
  })

  it("uses a module-specific label when available", () => {
    expect(settingsLabelKeyForActivityButton("history")).toBe("activityBar.historySettings")
    expect(settingsLabelKeyForActivityButton("network")).toBe("activityBar.graphSettings")
    expect(settingsLabelKeyForActivityButton("tags")).toBe("activityBar.tagsSettings")
  })

  it("opens synchronization for refresh", () => {
    expect(settingsTargetForActivityButton("refresh")).toEqual({ section: "sync" })
  })
})
