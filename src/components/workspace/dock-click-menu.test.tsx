// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

import { ActivityBar } from "./activity-bar"

function presetsButton() {
  const { container } = render(
    <ActivityBar
      side="left"
      buttons={[{ defId: "presets", side: "left", order: 0 }]}
      activeView={null}
      isPanelOpen={false}
      onActivate={vi.fn()}
      onPointerDownButton={() => vi.fn()}
      draggingId={null}
      onOpenSettings={vi.fn()}
    />,
  )
  return container.querySelector('[data-activity-button="presets"]') as HTMLElement
}

afterEach(cleanup)

describe("the menu of a dock button", () => {
  it("stays closed while the button is held and opens on the click", () => {
    const button = presetsButton()
    fireEvent.pointerDown(button, { button: 0 })
    expect(screen.queryByRole("menu")).toBeNull()
    fireEvent.pointerUp(button, { button: 0 })
    fireEvent.click(button)
    expect(screen.getByRole("menu")).toBeTruthy()
  })

  it("stays closed after a drag", () => {
    const button = presetsButton()
    fireEvent.pointerDown(button, { button: 0 })
    button.setAttribute("data-suppress-click", "true")
    fireEvent.click(button)
    expect(screen.queryByRole("menu")).toBeNull()
  })

  it("opens from the keyboard", () => {
    const button = presetsButton()
    fireEvent.keyDown(button, { key: "Enter" })
    expect(screen.getByRole("menu")).toBeTruthy()
  })
})
