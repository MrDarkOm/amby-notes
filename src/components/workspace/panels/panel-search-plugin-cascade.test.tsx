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
