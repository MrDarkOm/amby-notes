// @vitest-environment happy-dom
import { act, cleanup, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import {
  KEYBOARD_MIN_SHRINK_PX,
  evaluateKeyboardViewport,
  useKeyboardViewport,
} from "./keyboard-viewport"
import { selectKeyboardOpen, useMobileKeyboardStore } from "./keyboard-store"

describe("evaluateKeyboardViewport", () => {
  const portrait = { width: 390, height: 844 }

  it("learns the full height while no editor is focused", () => {
    const next = evaluateKeyboardViewport({ baseline: 700, width: 390 }, portrait, false)
    expect(next).toEqual({ baseline: 844, width: 390, shrunk: false })
  })

  it("reports a shrunk viewport only for a focused editor and a large shrink", () => {
    const prev = { baseline: 844, width: 390 }
    const small = { width: 390, height: 844 - (KEYBOARD_MIN_SHRINK_PX - 1) }
    const big = { width: 390, height: 520 }
    expect(evaluateKeyboardViewport(prev, small, true).shrunk).toBe(false)
    expect(evaluateKeyboardViewport(prev, big, true).shrunk).toBe(true)
    expect(evaluateKeyboardViewport(prev, big, false).shrunk).toBe(false)
  })

  it("keeps the baseline while the keyboard is up", () => {
    const next = evaluateKeyboardViewport(
      { baseline: 844, width: 390 },
      { width: 390, height: 520 },
      true,
    )
    expect(next.baseline).toBe(844)
  })

  it("treats a rotation with the keyboard up as a new full height of the old width", () => {
    const next = evaluateKeyboardViewport(
      { baseline: 844, width: 390 },
      { width: 844, height: 150 },
      true,
    )
    expect(next.baseline).toBe(390)
    expect(next.shrunk).toBe(true)
  })

  it("keeps the toolbar when the keyboard leaves portrait shorter than its width", () => {
    const landscape = evaluateKeyboardViewport(
      { width: 360, baseline: 640 },
      { width: 640, height: 140 },
      true,
    )
    const back = evaluateKeyboardViewport(landscape, { width: 360, height: 300 }, true)
    expect(back).toEqual({ width: 360, baseline: 640, shrunk: true })
    expect(evaluateKeyboardViewport(back, { width: 360, height: 640 }, true).shrunk).toBe(false)
  })

  it("re-learns the height after a split-screen width change without a rotation", () => {
    const next = evaluateKeyboardViewport(
      { baseline: 844, width: 390 },
      { width: 300, height: 420 },
      false,
    )
    expect(next).toEqual({ baseline: 420, width: 300, shrunk: false })
  })
})

describe("useKeyboardViewport", () => {
  beforeEach(() => {
    useMobileKeyboardStore.getState().reset()
    Object.defineProperty(window, "innerWidth", { value: 390, configurable: true })
    Object.defineProperty(window, "innerHeight", { value: 844, configurable: true, writable: true })
  })
  afterEach(() => {
    cleanup()
    useMobileKeyboardStore.getState().reset()
  })

  function resizeTo(height: number) {
    act(() => {
      ;(window as { innerHeight: number }).innerHeight = height
      window.dispatchEvent(new Event("resize"))
    })
  }

  it("opens when a focused editor's window shrinks and closes when it grows back", () => {
    renderHook(() => useKeyboardViewport())
    act(() => useMobileKeyboardStore.getState().setEditor({} as never))
    expect(selectKeyboardOpen(useMobileKeyboardStore.getState())).toBe(false)
    resizeTo(520)
    expect(selectKeyboardOpen(useMobileKeyboardStore.getState())).toBe(true)
    resizeTo(844)
    expect(selectKeyboardOpen(useMobileKeyboardStore.getState())).toBe(false)
  })

  it("closes when the editor loses focus", () => {
    renderHook(() => useKeyboardViewport())
    act(() => useMobileKeyboardStore.getState().setEditor({} as never))
    resizeTo(520)
    act(() => useMobileKeyboardStore.getState().setEditor(null))
    expect(selectKeyboardOpen(useMobileKeyboardStore.getState())).toBe(false)
  })

  it("follows visualViewport resizes too", () => {
    const listeners = new Set<() => void>()
    const vv = {
      height: 844,
      width: 390,
      addEventListener: (_: string, fn: () => void) => listeners.add(fn),
      removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
    }
    Object.defineProperty(window, "visualViewport", { value: vv, configurable: true })
    renderHook(() => useKeyboardViewport())
    act(() => useMobileKeyboardStore.getState().setEditor({} as never))
    act(() => {
      vv.height = 500
      listeners.forEach((fn) => fn())
    })
    expect(selectKeyboardOpen(useMobileKeyboardStore.getState())).toBe(true)
    Object.defineProperty(window, "visualViewport", { value: undefined, configurable: true })
  })
})

describe("selectKeyboardCompact", () => {
  it("is true only for an open keyboard in a short window", async () => {
    const { selectKeyboardCompact } = await import("./keyboard-store")
    const editor = {} as never
    expect(selectKeyboardCompact({ editor, shrunk: true, height: 200 })).toBe(true)
    expect(selectKeyboardCompact({ editor, shrunk: true, height: 700 })).toBe(false)
    expect(selectKeyboardCompact({ editor: null, shrunk: true, height: 200 })).toBe(false)
  })
})
