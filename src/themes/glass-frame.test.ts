import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"

const chrome = readFileSync(new URL("./areas/window-chrome.css", import.meta.url), "utf8")

describe("native glass frame clearing", () => {
  it("clears only marked frame parts, never every surface-coloured control", () => {
    const rule = chrome.slice(chrome.indexOf('html[data-native-glass="true"],'))
    const selector = rule.slice(0, rule.indexOf("{"))
    expect(selector).toContain("[data-glass-frame]")
    expect(selector).not.toContain(".bg-surface")
  })
})
