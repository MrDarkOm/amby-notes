// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { TOKEN_REGISTRY } from "@/themes/tokens"
import DesignReference from "./design-reference"

afterEach(cleanup)

describe("design reference", () => {
  it("lists every registry token and offers every concrete built-in theme", () => {
    render(<DesignReference />)
    for (const spec of TOKEN_REGISTRY)
      expect(screen.getAllByText(spec.name).length).toBeGreaterThan(0)
    for (const id of [
      "dark",
      "light",
      "catppuccin",
      "catppuccin-light",
      "gruvbox",
      "gruvbox-light",
    ])
      expect(screen.getByRole("button", { name: id })).toBeTruthy()
  })

  it("renders the page under the chosen theme", () => {
    const { container } = render(<DesignReference />)
    expect(container.firstElementChild?.className).toContain("dark")
    fireEvent.click(screen.getByRole("button", { name: "light" }))
    expect(container.firstElementChild?.className).toContain("light")
  })
})
