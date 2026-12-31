// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { useResizePreview } from "./use-resize-preview"

function setup() {
  vi.useFakeTimers()
  const drag = { axis: "y" as const, preview: vi.fn(), restore: vi.fn(), commit: vi.fn() }
  function Handle() {
    const { begin } = useResizePreview()
    return <div role="separator" onPointerDown={(event) => begin(event, drag)} />
  }
  const { unmount } = render(<Handle />)
  fireEvent.pointerDown(screen.getByRole("separator"), { pointerId: 3, button: 0, clientY: 100 })
  return { ...drag, unmount }
}

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

it("paints once per frame and commits the release even before a pending frame", () => {
  const { preview, commit, restore } = setup()
  fireEvent.pointerMove(window, { pointerId: 3, clientY: 120 })
  fireEvent.pointerMove(window, { pointerId: 3, clientY: 125 })
  fireEvent.pointerMove(window, { pointerId: 5, clientY: 180 })
  act(() => vi.advanceTimersByTime(20))
  expect(preview).toHaveBeenCalledExactlyOnceWith(125)
  fireEvent.pointerMove(window, { pointerId: 3, clientY: 130 })
  fireEvent.pointerUp(window, { pointerId: 3, clientY: 135 })
  act(() => vi.advanceTimersByTime(20))
  expect(preview).toHaveBeenCalledTimes(1)
  expect(commit).toHaveBeenCalledExactlyOnceWith(135)
  expect(restore).toHaveBeenCalledOnce()
})

it.each(["blur", "pointercancel", "unmount"])(
  "clears the preview on %s without saving",
  (reason) => {
    const { preview, commit, restore, unmount } = setup()
    fireEvent.pointerMove(window, { pointerId: 3, clientY: 135 })
    if (reason === "blur") fireEvent(window, new Event("blur"))
    else if (reason === "pointercancel") fireEvent.pointerCancel(window, { pointerId: 3 })
    else unmount()
    fireEvent.pointerUp(window, { pointerId: 3, clientY: 155 })
    act(() => vi.advanceTimersByTime(20))
    expect(preview).not.toHaveBeenCalled()
    expect(commit).not.toHaveBeenCalled()
    expect(restore).toHaveBeenCalledOnce()
    expect(document.body.style.cursor).toBe("")
  },
)
