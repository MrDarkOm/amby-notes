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

// In a narrow window the pinned panel floats over the page: the see-through share of a panel that
// lies on the window material would leave the page text showing through its list.
describe("native glass floating panel", () => {
  const css = chrome.replace(/\/\*[\s\S]*?\*\//gu, "")
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/gu)].map(([, selector, body]) => ({
    selector: selector!.trim(),
    body: body!,
  }))
  const rule = (declaration: string) =>
    rules.find(
      ({ selector, body }) =>
        selector.includes(".amby-sidebar-overlay--compact-left") &&
        selector.includes('[data-native-glass="true"]') &&
        body.includes(declaration),
    )

  it("gives the floating panel and its raised rail one nearly opaque panel colour", () => {
    const colour = rule("--color-panel-bg:")
    expect(colour?.selector).toContain(".amby-sidebar-overlay--compact-right")
    expect(colour?.selector).toContain("[data-dock-rail][data-raised]")
    // Readable even where the blur does not render over the window material.
    const share = /var\(--glass-panel-base\)\s+(\d+)%/u.exec(colour!.body)?.[1]
    expect(Number(share)).toBeGreaterThanOrEqual(92)
  })

  it("blurs what is under it like the other floating layers", () => {
    const blur = rule("backdrop-filter: var(--glass-filter)")
    expect(blur?.selector).toContain(".amby-panel-host")
    expect(blur?.body).toContain("-webkit-backdrop-filter: var(--glass-filter)")
  })

  it("keeps the bars over a page dense and blurred in the colour of the frame", () => {
    const bar = rules.find(({ selector }) => selector.includes('[class~="bg-surface"]'))
    expect(bar?.selector).toContain('[class*="backdrop-blur"]')
    expect(bar?.body).toContain("var(--glass-surface-base) var(--glass-overlay-mix)")
    expect(bar?.body).toContain("-webkit-backdrop-filter: var(--glass-filter)")
  })
})
