import { icons as lucideCatalog } from "lucide-react"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"

import {
  isRichIconValue,
  loadIconCatalog,
  makeIconValue,
  parseIconValue,
  PICKER_ICON_NAMES,
} from "./icon-values"

function expectedIconName(name: string) {
  return name
    .replace(/([a-z0-9])([A-Z])/gu, "$1-$2")
    .replace(/([A-Z])([A-Z][a-z])/gu, "$1-$2")
    .toLowerCase()
}

describe("icon values", () => {
  it.each([
    "amby-icon:star:%",
    "amby-icon:star:%FF",
    "amby-icon:star:%E0%A4%A",
    "amby-icon:__proto__:",
    "amby-icon:constructor:",
    "amby-icon:toString:",
    "amby-icon:unknown:",
    "amby-icon::%23fff",
    "amby-icon:star",
  ])("does not crash for damaged or unknown %s", (value) => {
    expect(parseIconValue(value)).toBeNull()
    expect(isRichIconValue(value)).toBe(false)
  })

  it("produces the exact persisted amby-icon format in makeIconValue", () => {
    expect(makeIconValue("star", "#a855f7")).toBe("amby-icon:star:%23a855f7")
    expect(makeIconValue("flag", "")).toBe("amby-icon:flag:")
    expect(makeIconValue("clock1", "rgb(1, 2, 3)")).toBe("amby-icon:clock1:rgb(1%2C%202%2C%203)")
  })

  it("round-trips known colored icons synchronously including digit-suffixed names", () => {
    for (const [name, color] of [
      ["star", "#a855f7"],
      ["database", "#0ea5e9"],
      ["clock1", "#22c55e"],
      ["arrow-down01", ""],
    ] as const) {
      const value = makeIconValue(name, color)
      const parsed = parseIconValue(value)
      expect(parsed?.name).toBe(name)
      expect(parsed?.color).toBe(color)
      expect(isRichIconValue(value)).toBe(true)
    }
  })

  it("accepts cropped raster images but rejects SVG data", () => {
    expect(isRichIconValue("data:image/png;base64,AAAA")).toBe(true)
    expect(isRichIconValue("data:image/jpeg;base64,AAAA")).toBe(true)
    expect(isRichIconValue("data:image/webp;base64,AAAA")).toBe(true)
    expect(isRichIconValue("data:image/gif;base64,AAAA")).toBe(true)
    expect(isRichIconValue("data:image/svg+xml;base64,AAAA")).toBe(false)
  })

  it("keeps the picker list sorted, complete, and searchable", () => {
    const expectedNames = Object.keys(lucideCatalog)
      .map(expectedIconName)
      .sort((left, right) => left.localeCompare(right))
    const actualNames = [...PICKER_ICON_NAMES]

    expect(actualNames).toHaveLength(expectedNames.length)
    expect(actualNames).toEqual(expectedNames)

    const filtered = PICKER_ICON_NAMES.filter((name) =>
      name.includes("  STAR ".trim().toLowerCase()),
    )
    expect(filtered.includes("star")).toBe(true)
    expect(filtered.every((name) => name.includes("star"))).toBe(true)
  })

  it("loads the full icon catalog lazily once and resolves every known icon", async () => {
    const first = loadIconCatalog()
    const second = loadIconCatalog()
    const [catalogA, catalogB] = await Promise.all([first, second])
    expect(catalogA).toBe(catalogB)

    for (const name of PICKER_ICON_NAMES) {
      expect(catalogA.get(name)).toBeDefined()
    }
    expect(catalogA.get("__proto__")).toBeUndefined()
    expect(catalogA.get("not-a-real-icon")).toBeUndefined()

    const parsed = parseIconValue(makeIconValue("star", "#a855f7"))
    expect(parsed?.Icon).toBe(catalogA.get("star"))
  })

  it("renders identical SVG markup to lucide-react for every icon in the catalog", async () => {
    const catalog = await loadIconCatalog()
    const entries = Object.entries(lucideCatalog)
    expect(entries).toHaveLength(PICKER_ICON_NAMES.length)

    for (const [pascalName, RealIcon] of entries) {
      const name = expectedIconName(pascalName)
      const VendoredIcon = catalog.get(name)
      expect(VendoredIcon, `missing vendored icon for ${name}`).toBeDefined()
      const vendoredMarkup = renderToStaticMarkup(createElement(VendoredIcon!))
      const realMarkup = renderToStaticMarkup(createElement(RealIcon))
      expect(vendoredMarkup, `markup drift for ${name}`).toBe(realMarkup)
    }
  })
})
