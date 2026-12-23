// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import i18n from "@/lib/i18n"
import { DebugSettings } from "./settings-debug"

beforeEach(async () => {
  await i18n.changeLanguage("en")
})
afterEach(cleanup)

describe("design reference link", () => {
  it("opens the development-only reference page in its own tab", () => {
    render(<DebugSettings />)
    const link = screen.getByRole("link", { name: "Open reference" })
    expect(link.getAttribute("href")).toBe("?ambyView=design-reference")
    expect(link.getAttribute("target")).toBe("_blank")
  })
})
