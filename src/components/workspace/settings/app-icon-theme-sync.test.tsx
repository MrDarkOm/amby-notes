// @vitest-environment happy-dom
import { cleanup, render } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { readMobileAppIconAppearance, resolveAppIconPort } from "@/lib/storage/app-icon-port"
import { AppIconThemeSync } from "./app-icon-theme-sync"

vi.mock("next-themes", () => ({ useTheme: () => ({ resolvedTheme: "light" }) }))
vi.mock("@/lib/platform", () => ({ isMobileShell: () => true }))

const APPEARANCE_KEY = "amby.mobile.appIconAppearance"
const setAppIcon = vi.fn()

function bridge(current: string) {
  window.AmbyAndroid = { appIcon: () => current, setAppIcon }
}

beforeEach(() => {
  localStorage.clear()
  setAppIcon.mockClear()
})

afterEach(() => {
  cleanup()
  delete window.AmbyAndroid
})

describe("app icon and the theme", () => {
  it("leaves the phone icon alone until Auto is chosen", () => {
    bridge("default")
    render(<AppIconThemeSync />)
    expect(setAppIcon).not.toHaveBeenCalled()
  })

  it("follows the theme on the phone once Auto is chosen", () => {
    bridge("default")
    localStorage.setItem(APPEARANCE_KEY, "auto")
    render(<AppIconThemeSync />)
    expect(setAppIcon).toHaveBeenCalledWith("default-light")
  })

  it.each([
    ["default", "dark"],
    ["default-light", "light"],
    ["writer", "light"],
    ["writer-dark", "dark"],
  ])("shows the variant already in use on the phone: %s is %s", (current, expected) => {
    bridge(current)
    expect(readMobileAppIconAppearance()).toBe(expected)
  })

  it("starts the desktop with the dark icon even under a light theme", async () => {
    const port = resolveAppIconPort()
    expect(await port.syncTheme("light")).toMatchObject({
      appearance: "dark",
      effectiveTone: "dark",
    })
    expect(await port.setIcon("default", "auto")).toMatchObject({ effectiveTone: "light" })
  })
})
