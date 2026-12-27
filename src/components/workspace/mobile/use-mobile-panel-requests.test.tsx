// @vitest-environment happy-dom
// On the phone a panel is seen only when its side is opened: "Open archive" opens it.
import { cleanup, renderHook } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { requestOpenPanel } from "../panel-navigation"
import { useMobilePanelRequests } from "./use-mobile-panel-requests"

afterEach(cleanup)

describe("a request for a panel on the phone", () => {
  it("opens the side the panel is docked on, and nothing for a panel without a button", () => {
    const open = vi.fn()
    renderHook(() => useMobilePanelRequests([{ defId: "archive", side: "left", order: 0 }], open))
    requestOpenPanel("archive")
    expect(open).toHaveBeenCalledExactlyOnceWith("left")
    requestOpenPanel("history")
    expect(open).toHaveBeenCalledTimes(1)
  })
})
