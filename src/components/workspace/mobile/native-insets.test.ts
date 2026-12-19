// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest"
import { installNativeInsets } from "./native-insets"

const root = document.documentElement

afterEach(() => {
  delete (window as { AmbyAndroid?: unknown }).AmbyAndroid
  delete (window as { __ambyApplyInsets?: unknown }).__ambyApplyInsets
  root.style.removeProperty("--amby-inset-top")
  root.style.removeProperty("--amby-inset-bottom")
})

describe("native system-bar insets", () => {
  it("does nothing without the Android bridge", () => {
    const dispose = installNativeInsets()
    expect(root.style.getPropertyValue("--amby-inset-top")).toBe("")
    dispose()
  })

  it("reads the initial insets and follows later pushes", () => {
    window.AmbyAndroid = { insets: () => "24,48" }
    const dispose = installNativeInsets()
    expect(root.style.getPropertyValue("--amby-inset-top")).toBe("24px")
    expect(root.style.getPropertyValue("--amby-inset-bottom")).toBe("48px")
    ;(window as unknown as { __ambyApplyInsets: (t: number, b: number) => void }).__ambyApplyInsets(
      24,
      0,
    )
    expect(root.style.getPropertyValue("--amby-inset-bottom")).toBe("0px")
    dispose()
    expect(root.style.getPropertyValue("--amby-inset-top")).toBe("")
  })
})

describe("system-bar icon contrast", () => {
  afterEach(() => {
    root.classList.remove("dark")
    vi.restoreAllMocks()
  })

  /** happy-dom has no canvas: each read returns the next pixel of the current "editor background". */
  function mockPixel(pixel: () => number[]) {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      clearRect: () => {},
      fillRect: () => {},
      getImageData: () => ({ data: pixel() }),
    } as unknown as CanvasRenderingContext2D)
    vi.spyOn(window, "getComputedStyle").mockReturnValue({
      backgroundColor: "oklch(0.5 0 0)",
    } as CSSStyleDeclaration)
  }

  it("follows the editor background through live theme switches", async () => {
    let shade = 250
    mockPixel(() => [shade, shade, shade, 255])
    const setSystemBarsLight = vi.fn()
    window.AmbyAndroid = { insets: () => "24,48", setSystemBarsLight }
    const dispose = installNativeInsets()
    expect(setSystemBarsLight.mock.calls).toEqual([[true]])

    shade = 30
    root.classList.add("dark")
    await vi.waitFor(() => expect(setSystemBarsLight).toHaveBeenLastCalledWith(false))

    shade = 240
    root.style.setProperty("--color-editor-bg", "white")
    await vi.waitFor(() => expect(setSystemBarsLight).toHaveBeenLastCalledWith(true))
    expect(setSystemBarsLight).toHaveBeenCalledTimes(3)

    dispose()
    shade = 30
    root.classList.remove("dark")
    await new Promise((resolve) => setTimeout(resolve))
    expect(setSystemBarsLight).toHaveBeenCalledTimes(3)
    root.style.removeProperty("--color-editor-bg")
  })

  it("falls back to the dark class when the colour cannot be measured", async () => {
    mockPixel(() => [0, 0, 0, 0])
    const setSystemBarsLight = vi.fn()
    root.classList.add("dark")
    window.AmbyAndroid = { insets: () => "24,48", setSystemBarsLight }
    const dispose = installNativeInsets()
    expect(setSystemBarsLight).toHaveBeenLastCalledWith(false)
    root.classList.remove("dark")
    await vi.waitFor(() => expect(setSystemBarsLight).toHaveBeenLastCalledWith(true))
    dispose()
  })
})
