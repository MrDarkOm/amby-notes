import { readFileSync } from "node:fs"
import { runInNewContext } from "node:vm"
import { expect, it } from "vitest"

const script = readFileSync(new URL("../../public/theme-bootstrap.js", import.meta.url), "utf8")

it.each([
  [{ "amby:theme-background": "#123456" }, undefined],
  [{ "amby:theme-background:v2": "150 20% 8%" }, undefined],
  [{ "amby:theme-background:v2": "rebeccapurple" }, "rebeccapurple"],
])("starts with a supported full colour from the v2 cache only", (entries, expected) => {
  const style = new Map()
  runInNewContext(script, {
    localStorage: { getItem: (key: string) => (entries as Record<string, string>)[key] },
    CSS: {
      supports: (_property: string, value: string) =>
        value === "rebeccapurple" || value === "#123456",
    },
    document: {
      documentElement: {
        style: { setProperty: style.set.bind(style) },
        classList: { toggle() {}, add() {} },
      },
    },
  })
  expect(style.get("--color-surface")).toBe(expected)
})
