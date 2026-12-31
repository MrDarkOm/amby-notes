// @vitest-environment happy-dom
import { renderHook, waitFor } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { useWebTabPrototype } from "./use-web-tab-prototype"

const installed = vi.hoisted(() => ({ live: 0, calls: 0 }))

vi.mock("@/lib/storage", () => ({ isTauri: () => true }))
vi.mock("./web-tab", () => ({ webTabSupported: () => true }))
vi.mock("./web-tab-tab", () => ({
  installWebTabPrototype: () => {
    installed.calls += 1
    installed.live = installed.calls
    // Like the real one, a disposer removes the command whoever installed it.
    return () => {
      installed.live = 0
    }
  },
}))

describe("useWebTabPrototype", () => {
  it("keeps the command installed when the effect runs twice", async () => {
    renderHook(() => useWebTabPrototype(true), { reactStrictMode: true })
    await waitFor(() => expect(installed.calls).toBeGreaterThan(0))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(installed.live).toBeGreaterThan(0)
  })
})
