// @vitest-environment happy-dom
import { readFileSync } from "node:fs"
import { cleanup, render, screen } from "@testing-library/react"
import postcss from "postcss"
import { afterEach, describe, expect, it } from "vitest"

import { PanelSearch } from "./panel-header"

afterEach(cleanup)

describe("PanelSearch inside a plugin", () => {
  it("keeps its icon padding in an unlayered rule that plugin utilities cannot override", () => {
    render(<PanelSearch value="" onChange={() => {}} placeholder="Search" />)
    const input = screen.getByRole("textbox", { name: "Search" })
    expect(input.className).toContain("amby-panel-search-input")

    // A plugin's utilities live in the `plugins` layer, above the host's `utilities`: its `px-3`
    // would beat the field's `pl-8`. Only an unlayered rule outranks every layer.
    const css = readFileSync("src/themes/components/primitives.css", "utf8")
    const root = postcss.parse(css)
    const rules: postcss.Rule[] = []
    root.walkRules(/amby-panel-search-input/, (rule) => {
      rules.push(rule)
    })
    expect(rules.length).toBeGreaterThan(0)
    // Padding, size and both backgrounds (plain and dark) are all pinned there.
    const declared = rules.flatMap((rule) =>
      rule.nodes.map((node) => (node as postcss.Declaration).prop),
    )
    expect(declared).toEqual(
      expect.arrayContaining(["padding-left", "font-size", "background-color"]),
    )
    expect(rules.some((rule) => rule.selector.startsWith(".dark "))).toBe(true)
    for (const rule of rules) {
      let parent = rule.parent
      while (parent && parent.type !== "root") {
        expect(parent.type === "atrule" && (parent as postcss.AtRule).name === "layer").toBe(false)
        parent = parent.parent
      }
    }
  })
})

function findMobileRules(selectorPart: string): Array<{ selector: string; rule: postcss.Rule }> {
  const css = readFileSync("src/themes/areas/mobile.css", "utf8")
  const root = postcss.parse(css)
  const matches: Array<{ selector: string; rule: postcss.Rule }> = []
  root.walkRules((rule) => {
    for (const selector of rule.selectors) {
      if (selector.includes(selectorPart)) matches.push({ selector, rule })
    }
  })
  return matches
}

function isUnlayered(rule: postcss.Rule): boolean {
  let parent = rule.parent
  while (parent && parent.type !== "root") {
    if (parent.type === "atrule" && (parent as postcss.AtRule).name === "layer") return false
    parent = parent.parent
  }
  return true
}

function declMap(rule: postcss.Rule): Record<string, string> {
  const result: Record<string, string> = {}
  rule.walkDecls((decl) => {
    result[decl.prop] = decl.value
  })
  return result
}

describe("PanelSearch mobile selectors", () => {
  it("targets the search icon and trailing action buttons without bare div:has()", () => {
    const mobileCss = readFileSync("src/themes/areas/mobile.css", "utf8")
    expect(mobileCss).not.toMatch(/\bdiv:has\(/u)

    const { container } = render(
      <div className="amby-mobile-panel">
        <PanelSearch
          value=""
          onChange={() => {}}
          placeholder="Search"
          trailing={
            <div>
              <button type="button">Filter</button>
            </div>
          }
        />
      </div>,
    )

    const icon = container.querySelector("svg")
    const button = screen.getByRole("button", { name: "Filter" })
    expect(icon).not.toBeNull()
    expect(icon?.classList.contains("amby-panel-search-icon")).toBe(true)
    expect(container.querySelector(".amby-panel-search-row")).not.toBeNull()

    const iconRules = findMobileRules(".amby-panel-search-icon")
    expect(iconRules).toHaveLength(1)
    expect(iconRules[0]!.selector).toBe(".amby-mobile-panel .amby-panel-search-icon")
    expect(isUnlayered(iconRules[0]!.rule)).toBe(true)
    expect(declMap(iconRules[0]!.rule)).toMatchObject({ top: "14px" })
    expect(Array.from(container.querySelectorAll(iconRules[0]!.selector))).toEqual([icon])

    const buttonRules = findMobileRules(".amby-panel-search-row")
    expect(buttonRules).toHaveLength(1)
    expect(buttonRules[0]!.selector).toBe(
      ".amby-mobile-panel .amby-panel-search-row > div > button",
    )
    expect(isUnlayered(buttonRules[0]!.rule)).toBe(true)
    expect(declMap(buttonRules[0]!.rule)).toMatchObject({
      "min-height": "var(--amby-mobile-touch-target)",
      "min-width": "var(--amby-mobile-touch-target)",
    })
    expect(Array.from(container.querySelectorAll(buttonRules[0]!.selector))).toEqual([button])

    // Desktop PanelSearch renders outside .amby-mobile-panel and must not match mobile rules.
    const desktop = render(
      <PanelSearch
        value=""
        onChange={() => {}}
        placeholder="Desktop search"
        trailing={
          <div>
            <button type="button">Desktop filter</button>
          </div>
        }
      />,
    )
    expect(desktop.container.querySelectorAll(iconRules[0]!.selector)).toHaveLength(0)
    expect(desktop.container.querySelectorAll(buttonRules[0]!.selector)).toHaveLength(0)
  })
})
