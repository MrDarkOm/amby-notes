// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

const state = vi.hoisted(() => ({ mobile: false, windowCalls: 0 }))

vi.mock("@/lib/platform", () => ({ isMobileShell: () => state.mobile }))
vi.mock("@/lib/storage", () => ({ isTauri: () => true }))
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => {
    state.windowCalls += 1
    return {
      isMaximized: async () => false,
      onResized: async () => () => {},
    }
  },
}))
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

import { EmptyStateHeader } from "./empty-state-header"

afterEach(() => {
  cleanup()
  state.windowCalls = 0
})

describe("EmptyStateHeader", () => {
  it("shows no window controls and touches no window API on a mobile shell", () => {
    state.mobile = true
    render(<EmptyStateHeader />)
    expect(screen.queryByLabelText("settings.window.minimize")).toBeNull()
    expect(state.windowCalls).toBe(0)
  })

  it("keeps the window controls on desktop", () => {
    state.mobile = false
    render(<EmptyStateHeader />)
    expect(state.windowCalls).toBeGreaterThan(0)
  })
})
