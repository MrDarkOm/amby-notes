import { readFileSync } from "node:fs"
import { expect, it } from "vitest"

const css = readFileSync(new URL("./components/overlays.css", import.meta.url), "utf8")

it("gives every floating layer of a dark theme an edge that shows on it", () => {
  const rule = css.slice(css.lastIndexOf("\n.dark"))
  for (const slot of ["dropdown-menu-content", "context-menu-content", "popover-content"])
    expect(rule).toContain(`[data-slot="${slot}"]`)
  expect(rule).toContain("border-color: color-mix(in oklch, var(--color-line-strong)")
})

it("outlines the panels, the page and its tab with one colour that shows in a dark theme", () => {
  const chrome = readFileSync(new URL("./areas/window-chrome.css", import.meta.url), "utf8")
  expect(chrome).toMatch(/\.dark \{\s+--amby-panel-edge: [^;]*--color-line-strong/u)
  expect(chrome).toMatch(/--amby-dock-line: var\(--amby-panel-edge\)/u)
  expect(chrome).toMatch(
    /\.amby-workspace-surface,[^{]*\.amby-active-tab-surface \{\s+border-color: var\(--amby-panel-edge\)/u,
  )
})
