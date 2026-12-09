import { describe, expect, it } from "vitest"
import { ACCENTS, DEFAULT_PREFS, normalizeAppPreferences } from "@/components/workspace/app-config"

describe("default accent", () => {
  it("is rose for settings that never chose one", () => {
    expect(DEFAULT_PREFS.accent).toBe("rose")
    expect(normalizeAppPreferences({}).accent).toBe("rose")
    expect(normalizeAppPreferences({ accent: "nonsense" }).accent).toBe("rose")
  })

  it("keeps every stored accent, violet included", () => {
    for (const accent of ACCENTS) {
      expect(normalizeAppPreferences({ accent }).accent).toBe(accent)
    }
  })
})
