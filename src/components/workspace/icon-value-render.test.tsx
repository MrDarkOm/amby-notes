// @vitest-environment happy-dom

import { cleanup, render, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"

import { IconValue } from "./icon-value"
import { makeIconValue } from "./icon-values"

afterEach(cleanup)

describe("IconValue rendering", () => {
  it("renders multiple known rich icons with their colors and SVG glyphs", async () => {
    const names = ["star", "database", "flag", "clock1"] as const
    const { container } = render(
      <div>
        {names.map((name) => (
          <IconValue key={name} value={makeIconValue(name, "#0ea5e9")} className="size-4" />
        ))}
      </div>,
    )

    await waitFor(() => {
      expect(container.querySelector(".lucide-star")).not.toBeNull()
      expect(container.querySelector(".lucide-database")).not.toBeNull()
      expect(container.querySelector(".lucide-flag")).not.toBeNull()
      expect(container.querySelector(".lucide-clock-1, .lucide-clock1")).not.toBeNull()
    })

    const svgs = container.querySelectorAll("svg")
    expect(svgs).toHaveLength(names.length)
    for (const svg of svgs) {
      expect(svg.getAttribute("data-amby-icon-color")).toBe("#0ea5e9")
      expect(svg.getAttribute("class")).toContain("size-4")
    }
  })

  it("falls back without throwing for unknown and malformed rich icon values", () => {
    for (const value of ["amby-icon:not-a-real-icon:%23ff0000", "amby-icon:star:%"]) {
      const { container } = render(
        <IconValue value={value} fallback={<span data-testid="fb">fb</span>} />,
      )
      expect(container.querySelector("svg")).toBeNull()
      cleanup()
    }
  })

  it("renders raster data-image values as img elements", () => {
    const src = "data:image/webp;base64,AAAA"
    const { container } = render(<IconValue value={src} className="size-4" />)
    const img = container.querySelector("img")
    expect(img?.getAttribute("src")).toBe(src)
    expect(img?.getAttribute("class")).toContain("size-4")
  })
})
