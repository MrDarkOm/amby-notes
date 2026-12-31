import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"

const css = readFileSync(new URL("./areas/mobile.css", import.meta.url), "utf8").replace(
  /\/\*[\s\S]*?\*\//gu,
  "",
)

function rules(selector: string): string[] {
  const found: string[] = []
  const pattern = /([^{}]+)\{([^{}]*)\}/gu
  for (const match of css.matchAll(pattern)) {
    const selectors = match[1]!.split(",").map((s) => s.trim())
    if (selectors.includes(selector)) found.push(match[2]!)
  }
  return found
}

describe("mobile chrome clearance", () => {
  it("keeps the island clearance out of the content container so text scrolls under the islands", () => {
    const selectors = [
      ".amby-mobile-content",
      ".amby-mobile-content[data-keyboard]",
      '.amby-mobile-content[data-has-tab-strip="true"]',
      '.amby-mobile-content[data-keyboard="compact"]',
    ]
    for (const selector of selectors) {
      for (const body of rules(selector))
        expect(body).not.toMatch(/(^|[;\s])padding(-top|-bottom)?\s*:/u)
    }
  })

  it("keeps system bar clearance when the header is hidden and below search", () => {
    expect(rules('.amby-mobile-content[data-keyboard="compact"]').join("")).toContain(
      "--amby-mobile-chrome-top: var(--amby-safe-top)",
    )
    expect(rules(".amby-mobile-search").join("")).toContain("var(--amby-safe-bottom)")
  })

  it("defines the clearance as variables on the container", () => {
    const all = rules(".amby-mobile-content").join("\n")
    expect(all).toContain("--amby-mobile-chrome-top:")
    expect(all).toContain("--amby-mobile-chrome-bottom:")
  })

  it("applies the clearance inside every mobile scroller", () => {
    for (const selector of [
      ".amby-mobile-content .amby-editor-scroll",
      ".amby-mobile-start",
      ".amby-mobile-desktop-only",
      ".amby-mobile-content [data-folder-scroll]",
    ]) {
      const body = rules(selector).join("\n")
      expect(body, selector).toContain("padding-top: var(--amby-mobile-chrome-top)")
      expect(body, selector).toContain("padding-bottom: var(--amby-mobile-chrome-bottom)")
    }
    const editor = rules(".amby-mobile-content .amby-editor-scroll").join("\n")
    expect(editor).toContain("scroll-padding-top: var(--amby-mobile-chrome-top)")
    expect(editor).toContain("scroll-padding-bottom: var(--amby-mobile-chrome-bottom)")
  })
})
