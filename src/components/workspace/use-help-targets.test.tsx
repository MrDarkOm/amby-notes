// @vitest-environment happy-dom

import { act, cleanup, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { useHelpTargets } from "./use-help-targets"

/** A control of the page chrome, with a box: the test DOM has no layout of its own. */
function addFocusButton() {
  const button = document.createElement("button")
  button.dataset.helpTarget = "focus"
  button.style.opacity = "1"
  button.getBoundingClientRect = () => new DOMRect(100, 50, 28, 28)
  document.body.append(button)
  return button
}

const ids = (targets: { id: string }[]) => targets.map((target) => target.id)

describe("useHelpTargets", () => {
  // The test DOM computes no opacity, and an empty one reads as transparent.
  beforeEach(() => {
    document.documentElement.style.opacity = "1"
    document.body.style.opacity = "1"
  })
  afterEach(() => {
    cleanup()
    document.body.replaceChildren()
  })

  /** Past the measurement that waits for the dock and sidebar to settle. */
  const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 450)))

  it("finds a control that appears after Help has been opened and has settled", async () => {
    const { result } = renderHook(() => useHelpTargets(true))
    await settle()
    expect(ids(result.current.targets)).not.toContain("focus")
    await act(async () => void addFocusButton())
    await settle()
    expect(ids(result.current.targets)).toContain("focus")
  })

  it("finds a control that becomes visible later", async () => {
    const button = addFocusButton()
    button.style.opacity = "0"
    const { result } = renderHook(() => useHelpTargets(true))
    await settle()
    await act(async () => void (button.style.opacity = "1"))
    await settle()
    expect(ids(result.current.targets)).toContain("focus")
  })

  it("does not render again for a change that moves no target", async () => {
    addFocusButton()
    let renders = 0
    renderHook(() => (renders++, useHelpTargets(true)))
    await settle()
    const before = renders
    await act(async () => void document.body.append(document.createElement("div")))
    await settle()
    expect(renders).toBe(before)
  })
})
