// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { revealSetting } from "./settings-reveal"

const FOUND = "data-settings-found"

describe("revealSetting", () => {
  let root: HTMLElement
  beforeEach(() => {
    vi.useFakeTimers()
    Element.prototype.scrollIntoView = vi.fn()
    root = document.body.appendChild(document.createElement("div"))
  })
  afterEach(() => {
    vi.useRealTimers()
    root.remove()
  })

  const row = (label: string, parent = root) => {
    const element = parent.appendChild(document.createElement("div"))
    element.className = "settings-row"
    element.innerHTML = `<div><span><span>${label}</span></span></div><button>x</button>`
    return element
  }

  it("marks the row of the label for a short while and brings it into view", () => {
    const other = row("Grid colour")
    const wanted = row("Grid")
    revealSetting(root, "Grid")
    expect(wanted.hasAttribute(FOUND)).toBe(true)
    expect(other.hasAttribute(FOUND)).toBe(false)
    expect(wanted.scrollIntoView).toHaveBeenCalled()
    vi.advanceTimersByTime(3000)
    expect(wanted.hasAttribute(FOUND)).toBe(false)
  })

  it("waits for a row that is drawn later, and skips a section that is not shown", async () => {
    const hidden = root.appendChild(document.createElement("div"))
    hidden.dataset.state = "inactive"
    const unseen = row("Grid", hidden)
    revealSetting(root, "Grid")
    const later = row("Grid")
    await vi.advanceTimersByTimeAsync(10)
    expect(later.hasAttribute(FOUND)).toBe(true)
    expect(unseen.hasAttribute(FOUND)).toBe(false)
  })

  it("marks the whole group for its heading, and nothing once cancelled", async () => {
    const section = root.appendChild(document.createElement("section"))
    section.innerHTML = "<h3>Export</h3><div></div>"
    revealSetting(root, "Export")
    expect(section.hasAttribute(FOUND)).toBe(true)

    const cancel = revealSetting(root, "Later")
    cancel()
    const late = row("Later")
    await vi.advanceTimersByTimeAsync(10)
    expect(late.hasAttribute(FOUND)).toBe(false)
    expect(section.hasAttribute(FOUND)).toBe(true)
  })

  it("clears the highlight timeout when stopped after finding the target", () => {
    const wanted = row("Grid")
    const stop = revealSetting(root, "Grid")
    expect(wanted.hasAttribute(FOUND)).toBe(true)
    stop()
    wanted.setAttribute(FOUND, "")
    vi.advanceTimersByTime(3000)
    expect(wanted.hasAttribute(FOUND)).toBe(true)
  })

  it("takes the mark off when cancelled while the row is still there", () => {
    const wanted = row("Grid")
    revealSetting(root, "Grid")()
    expect(wanted.hasAttribute(FOUND)).toBe(false)
  })
})
