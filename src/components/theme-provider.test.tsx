// @vitest-environment happy-dom
import { cleanup, fireEvent, render } from "@testing-library/react"
import { useTheme } from "next-themes"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ThemeProvider } from "./theme-provider"

function ThemeReader() {
  const { theme, resolvedTheme, setTheme } = useTheme()
  return (
    <button type="button" onClick={() => setTheme("light")}>
      {theme}:{resolvedTheme}
    </button>
  )
}

describe("ThemeProvider", () => {
  beforeEach(() => {
    localStorage.clear()
    document.documentElement.className = ""
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    })
  })
  afterEach(cleanup)

  it("renders without React client script tag warnings and keeps useTheme working", () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {})
    try {
      const { container, getByRole } = render(
        <ThemeProvider attribute="class" defaultTheme="dark" enableSystem>
          <ThemeReader />
        </ThemeProvider>,
      )
      const script = container.querySelector("script")
      expect(script?.getAttribute("type")).toBe("application/json")
      expect(document.documentElement.classList.contains("dark")).toBe(true)

      fireEvent.click(getByRole("button"))
      expect(getByRole("button").textContent).toBe("light:light")
      expect(document.documentElement.classList.contains("light")).toBe(true)

      const scriptWarnings = errorSpy.mock.calls.filter((call) =>
        call.some((arg) => typeof arg === "string" && arg.includes("Encountered a script tag")),
      )
      expect(scriptWarnings).toEqual([])
    } finally {
      errorSpy.mockRestore()
    }
  })
})
