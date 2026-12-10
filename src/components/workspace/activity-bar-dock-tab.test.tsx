// @vitest-environment happy-dom

import { cleanup, render, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

import { ActivityBar } from "./activity-bar"
import type { ActivityButton, PanelId, Side } from "./panel-registry"

const reduced = vi.hoisted(() => ({ value: false }))
vi.mock("motion/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("motion/react")>()),
  useReducedMotion: () => reduced.value,
}))

const buttons: ActivityButton[] = [
  { defId: "files", side: "left", order: 0 },
  { defId: "archive", side: "left", order: 1 },
  { defId: "search", side: "left", order: 2 },
]

function bar(props: { activeView: PanelId | null; isPanelOpen: boolean; side?: Side }) {
  const side = props.side ?? "left"
  return (
    <ActivityBar
      side={side}
      buttons={buttons.map((button) => ({ ...button, side }))}
      activeView={props.activeView}
      isPanelOpen={props.isPanelOpen}
      onActivate={vi.fn()}
      onPointerDownButton={() => vi.fn()}
      draggingId={null}
      onOpenSettings={vi.fn()}
    />
  )
}

const tabs = (container: HTMLElement) => container.querySelectorAll("[data-dock-tab]")
const tabOwner = (container: HTMLElement) =>
  tabs(container)[0]
    ?.parentElement?.querySelector("[data-activity-button]")
    ?.getAttribute("data-activity-button")

afterEach(() => {
  cleanup()
  reduced.value = false
})

describe("dock tab", () => {
  it("is one tab on the button of the open section panel, tagged with its side", () => {
    const { container } = render(bar({ activeView: "files", isPanelOpen: true }))
    expect(tabs(container)).toHaveLength(1)
    expect(tabs(container)[0]?.getAttribute("data-dock-tab")).toBe("left")
    expect(tabOwner(container)).toBe("files")
  })

  it("follows the active section", () => {
    // Layout animation does not run in happy-dom; the slide itself is checked in the browser.
    reduced.value = true
    const { container, rerender } = render(bar({ activeView: "files", isPanelOpen: true }))
    rerender(bar({ activeView: "archive", isPanelOpen: true }))
    expect(tabs(container)).toHaveLength(1)
    expect(tabOwner(container)).toBe("archive")
  })

  it("is absent while the panel is closed and never sits on an action button", async () => {
    const { container, rerender } = render(bar({ activeView: "files", isPanelOpen: false }))
    expect(tabs(container)).toHaveLength(0)
    rerender(bar({ activeView: null, isPanelOpen: true }))
    expect(tabs(container)).toHaveLength(0)
    rerender(bar({ activeView: "files", isPanelOpen: true }))
    expect(tabs(container)).toHaveLength(1)
    rerender(bar({ activeView: "files", isPanelOpen: false }))
    await waitFor(() => expect(tabs(container)).toHaveLength(0))
  })

  it("uses the side of its rail", () => {
    const { container } = render(bar({ activeView: "files", isPanelOpen: true, side: "right" }))
    expect(tabs(container)[0]?.getAttribute("data-dock-tab")).toBe("right")
  })

  it("leaves at once, without an exit animation, under reduced motion", () => {
    reduced.value = true
    const { container, rerender } = render(bar({ activeView: "files", isPanelOpen: true }))
    expect(tabs(container)).toHaveLength(1)
    rerender(bar({ activeView: "files", isPanelOpen: false }))
    expect(tabs(container)).toHaveLength(0)
  })
})
