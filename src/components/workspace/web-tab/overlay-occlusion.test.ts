// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest"
import { findCovering, watchPlacement } from "./overlay-occlusion"

/** jsdom lays nothing out: every element states its rectangle. */
function box(
  parent: Element,
  [left, top, width, height]: [number, number, number, number],
  style = "background-color: rgb(200, 0, 0)",
) {
  const element = document.createElement("div")
  element.setAttribute("style", style)
  element.getBoundingClientRect = () =>
    ({ left, top, width, height, right: left + width, bottom: top + height }) as DOMRect
  parent.append(element)
  return element
}

const page = () => box(document.body, [100, 100, 400, 300], "")

afterEach(() => document.body.replaceChildren())

describe("findCovering", () => {
  it("reports a painted element over the page, such as a menu or a dialog", () => {
    const target = page()
    const menu = box(document.body, [450, 50, 200, 100], "position: fixed; background-color: red")
    expect(findCovering(target)).toBe(menu)
  })

  it("ignores neighbours, ancestors, descendants and a touching edge", () => {
    const shell = box(document.body, [0, 0, 800, 600])
    const target = box(shell, [100, 100, 400, 300], "")
    box(target, [120, 120, 100, 20])
    box(shell, [0, 0, 100, 600])
    box(shell, [99.5, 100, 1, 300])
    expect(findCovering(target)).toBeNull()
  })

  it("ignores what is not on the screen", () => {
    const target = page()
    box(document.body, [100, 100, 50, 50], "background-color: red; visibility: hidden")
    box(document.body, [100, 100, 50, 50], "background-color: red; display: none")
    box(document.body, [100, 100, 50, 50], "background-color: red; opacity: 0")
    // A transparent wrapper paints nothing of its own.
    box(document.body, [0, 0, 800, 600], "position: fixed")
    expect(findCovering(target)).toBeNull()
  })

  it("counts a fade only while it runs, not after it has ended", () => {
    const target = page()
    const toast = box(document.body, [120, 120, 80, 20], "background-color: red; opacity: 0")
    const animation = { playState: "running" }
    toast.getAnimations = () => [animation as Animation]
    expect(findCovering(target)).toBe(toast)
    // A faded-out element can stay in the document with its finished animation holding it.
    animation.playState = "finished"
    expect(findCovering(target)).toBeNull()
  })

  it("counts text and borders, and finds content inside a transparent wrapper", () => {
    const target = page()
    const wrapper = box(document.body, [0, 0, 800, 600], "position: fixed")
    const label = box(wrapper, [200, 200, 80, 20], "")
    label.textContent = "tooltip"
    expect(findCovering(target)).toBe(label)
    label.textContent = ""
    label.setAttribute("style", "border: 1px solid red")
    expect(findCovering(target)).toBe(label)
  })

  it("respects the clipping of a scrolling ancestor, and lets a fixed element escape it", () => {
    const target = page()
    const sidebar = box(document.body, [0, 0, 100, 600], "overflow: hidden")
    const row = box(sidebar, [20, 150, 300, 20])
    expect(findCovering(target)).toBeNull()
    row.style.position = "fixed"
    expect(findCovering(target)).toBe(row)
  })

  it("hides the page while a modal overlay locks body pointer events, even if the menu sits beside it", () => {
    const target = page()
    box(document.body, [0, 0, 80, 100], "position: fixed; background-color: red")
    expect(findCovering(target)).toBeNull()
    document.body.style.pointerEvents = "none"
    try {
      expect(findCovering(target)).toBe(document.body)
    } finally {
      document.body.style.pointerEvents = ""
    }
    expect(findCovering(target)).toBeNull()
  })
})

describe("watchPlacement", () => {
  it("checks once per frame after a change and stops when disposed", async () => {
    const target = page()
    const check = vi.fn()
    const frame = () => new Promise((resolve) => setTimeout(resolve, 40))
    const stop = watchPlacement(target, check)
    await frame()
    expect(check).toHaveBeenCalledTimes(1)
    box(document.body, [0, 0, 1, 1])
    box(document.body, [0, 0, 1, 1])
    await frame()
    expect(check).toHaveBeenCalledTimes(2)
    stop()
    box(document.body, [0, 0, 1, 1])
    await frame()
    expect(check).toHaveBeenCalledTimes(2)
  })
})
