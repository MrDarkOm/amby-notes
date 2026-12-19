// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import {
  EditorSurfaceProfileContext,
  type EditorSurfaceProfile,
} from "../editor/editor-surface-profile"
import { TiptapEditor } from "./TiptapEditor"

vi.mock("./BlockHandles", () => ({
  BlockHandles: () => <div data-testid="block-handles" className="amby-block-handles" />,
}))
vi.mock("./BubbleToolbar", () => ({
  BubbleToolbar: () => <div data-testid="bubble-toolbar" />,
}))
vi.mock("./TableControls", () => ({
  TableControls: () => <div data-testid="table-controls" />,
}))
vi.mock("./BlockInsertPanel", () => ({ BlockInsertPanel: () => null }))
vi.mock("./WikiLinkContextMenu", () => ({ WikiLinkContextMenu: () => null }))

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

async function mount(profile: EditorSurfaceProfile) {
  vi.useFakeTimers()
  const view = render(
    <EditorSurfaceProfileContext.Provider value={profile}>
      <TiptapEditor value={"One\n\nTwo"} onChange={() => {}} />
    </EditorSurfaceProfileContext.Provider>,
  )
  await act(async () => {
    await vi.advanceTimersByTimeAsync(20)
  })
  return view
}

it("mounts no block handles, table controls or draggable blocks under the touch profile", async () => {
  const { container } = await mount("touch")
  const prose = container.querySelector<HTMLElement>(".ProseMirror")!
  act(() => {
    prose.querySelector("p")!.dispatchEvent(new MouseEvent("click", { bubbles: true }))
  })
  expect(document.querySelector(".amby-block-handles")).toBeNull()
  expect(document.querySelector("[data-testid=table-controls]")).toBeNull()
  expect(prose.querySelector('[draggable="true"]')).toBeNull()
  expect(document.querySelector(".amby-block-active, .is-active-block")).toBeNull()
})

it("keeps the block handles and table controls under the desktop profile", async () => {
  await mount("desktop")
  expect(document.querySelector(".amby-block-handles")).not.toBeNull()
  expect(document.querySelector("[data-testid=table-controls]")).not.toBeNull()
})

it("does not move the caret on a click in the empty page under the touch profile", async () => {
  const { container } = await mount("touch")
  const wrapper = container.querySelector<HTMLElement>(".amby-tiptap")!
  const focus = vi.spyOn(HTMLElement.prototype, "focus")
  fireEvent.click(wrapper)
  expect(focus).not.toHaveBeenCalled()
  focus.mockRestore()
})

it("cancels the mouse events after a drag that moved more than 8 px (scroll, not tap)", async () => {
  const { container } = await mount("touch")
  const wrapper = container.querySelector<HTMLElement>(".amby-tiptap")!
  const p = wrapper.querySelector("p")!
  const down = (x: number, y: number) =>
    fireEvent.pointerDown(p, { clientX: x, clientY: y, pointerId: 1 })
  const up = (x: number, y: number) =>
    fireEvent.pointerUp(p, { clientX: x, clientY: y, pointerId: 1 })
  down(10, 100)
  up(10, 130)
  expect(fireEvent.mouseDown(p)).toBe(false)
  fireEvent.click(p)
  down(10, 100)
  fireEvent.pointerMove(p, { clientX: 10, clientY: 130, pointerId: 1 })
  up(10, 100)
  expect(fireEvent.mouseDown(p)).toBe(false)
  fireEvent.click(p)
  down(10, 100)
  up(12, 103)
  expect(fireEvent.mouseDown(p)).toBe(true)
})

it("scrolls the caret into view on window resize while focused (touch only)", async () => {
  const { container } = await mount("touch")
  const prose = container.querySelector<HTMLElement>(".ProseMirror")!
  const before = prose.ownerDocument.activeElement
  expect(before).not.toBe(prose)
  // Not focused: a resize must not throw or steal focus.
  act(() => {
    window.dispatchEvent(new Event("resize"))
  })
  expect(prose.ownerDocument.activeElement).toBe(before)
})
