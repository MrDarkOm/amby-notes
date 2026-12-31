// @vitest-environment happy-dom
import * as React from "react"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { NoteOutlineRail } from "./note-outline-rail"
import { registerOutlineSource } from "./outline-registry"

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))

const HEADINGS = [
  { level: 1, text: "Intro" },
  { level: 2, text: "Details" },
]

let unregister: (() => void) | undefined

function setup() {
  vi.useFakeTimers()
  const reveal = vi.fn()

  function Harness() {
    const scrollRef = React.useRef<HTMLDivElement>(null)
    return (
      <div>
        <div ref={scrollRef}>
          <div data-testid="editor" tabIndex={-1} />
        </div>
        <NoteOutlineRail noteId="note-1" scrollRef={scrollRef} />
      </div>
    )
  }

  const view = render(<Harness />)
  const editor = screen.getByTestId("editor")
  unregister = registerOutlineSource(editor, {
    headings: () => HEADINGS,
    reveal: (index) => {
      reveal(index)
      editor.focus()
    },
    tops: () => [0, 120],
  })

  act(() => {
    vi.advanceTimersByTime(200)
  })

  const rail = view.container.querySelector<HTMLElement>("[data-note-outline]")
  if (!rail) throw new Error("Expected outline rail to render")
  return { editor, rail, reveal }
}

afterEach(() => {
  unregister?.()
  unregister = undefined
  cleanup()
  vi.useRealTimers()
})

function movePointer(from: HTMLElement, to: HTMLElement) {
  fireEvent.pointerOut(from, { pointerType: "mouse", relatedTarget: to })
  fireEvent.pointerOver(to, { pointerType: "mouse", relatedTarget: from })
}

it("keeps the hovered list open when reveal focuses the editor, then closes after pointer leaves", () => {
  const { editor, rail, reveal } = setup()

  movePointer(editor, rail)
  const item = screen.getByRole("button", { name: "Details" })

  item.focus()
  expect(document.activeElement).toBe(item)

  fireEvent.click(item)
  expect(reveal).toHaveBeenCalledExactlyOnceWith(1)
  expect(document.activeElement).toBe(editor)
  expect(screen.getByRole("navigation")).toBeTruthy()

  movePointer(rail, editor)
  expect(screen.getByRole("navigation")).toBeTruthy()
  act(() => {
    vi.advanceTimersByTime(150)
  })
  expect(screen.queryByRole("navigation")).toBeNull()
})

it("closes on blur when opened from the keyboard", () => {
  const { editor, rail } = setup()

  fireEvent.click(screen.getByRole("button", { name: "infoPanel.outline" }))
  const nav = screen.getByRole("navigation")
  expect(nav.contains(document.activeElement)).toBe(true)

  act(() => {
    editor.focus()
  })
  expect(document.activeElement).toBe(editor)
  expect(screen.queryByRole("navigation")).toBeNull()
  expect(rail.contains(document.activeElement)).toBe(false)
})
