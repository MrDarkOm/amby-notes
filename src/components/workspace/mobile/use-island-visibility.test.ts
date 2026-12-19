// @vitest-environment happy-dom
import { act, renderHook } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { useIslandVisibility } from "./use-island-visibility"

describe("useIslandVisibility", () => {
  it("hides islands after scrolling down more than 8px past 24px", () => {
    const onHide = vi.fn()
    const { result } = renderHook(() => useIslandVisibility({ onHide }))
    expect(result.current.hidden).toBe(false)

    // Small scroll near top keeps islands visible
    act(() => result.current.onScrollPosition(20))
    expect(result.current.hidden).toBe(false)

    // Scroll down <= 8px past 24px keeps islands visible
    act(() => result.current.onScrollPosition(26))
    expect(result.current.hidden).toBe(false)

    // Scroll down > 8px past 24px hides islands
    act(() => result.current.onScrollPosition(40))
    expect(result.current.hidden).toBe(true)
    expect(onHide).toHaveBeenCalledTimes(1)
  })

  it("reveals islands after scrolling up more than 8px or returning near the top", () => {
    const { result } = renderHook(() => useIslandVisibility())
    act(() => result.current.onScrollPosition(10))
    act(() => result.current.onScrollPosition(80))
    expect(result.current.hidden).toBe(true)

    // Small scroll up (<= 8px) does not reveal yet
    act(() => result.current.onScrollPosition(74))
    expect(result.current.hidden).toBe(true)

    // Scrolling up > 8px reveals islands
    act(() => result.current.onScrollPosition(60))
    expect(result.current.hidden).toBe(false)

    // Hide again, then jump near top (<= 16px)
    act(() => result.current.onScrollPosition(100))
    expect(result.current.hidden).toBe(true)
    act(() => result.current.onScrollPosition(12))
    expect(result.current.hidden).toBe(false)
  })

  it("tracks slow scrolling in both directions without reacting to jitter or duplicate events", () => {
    const onHide = vi.fn()
    const { result } = renderHook(() => useIslandVisibility({ onHide }))
    const scroll = (...positions: number[]) =>
      act(() => positions.forEach((top) => result.current.onScrollPosition(top)))

    scroll(20, 24, 27, 30, 30, 32)
    expect(result.current.hidden).toBe(false)
    scroll(33, 35, 38, 41, 44, 44)
    expect(result.current.hidden).toBe(true)
    scroll(40, 43, 39, 39, 36)
    expect(result.current.hidden).toBe(true)
    scroll(35)
    expect(result.current.hidden).toBe(false)
    scroll(39, 36, 40, 42, 43)
    expect(result.current.hidden).toBe(false)
    expect(onHide).toHaveBeenCalledTimes(1)
  })

  it("keeps both bars available until the first input after a tab restore", () => {
    const { result } = renderHook(() => useIslandVisibility())
    act(() => result.current.reset())
    act(() => result.current.onScrollPosition(1500))
    act(() => result.current.onScrollPosition(3000))
    expect(result.current.hidden).toBe(false)
    act(() => result.current.onUserInput())
    act(() => result.current.onScrollPosition(3003))
    expect(result.current.hidden).toBe(false)
    act(() => result.current.onScrollPosition(3100))
    expect(result.current.hidden).toBe(true)
  })

  it("keeps the offset and scroll direction after keyboard dismissal", () => {
    const { result } = renderHook(() => useIslandVisibility())
    const scroll = (top: number) => act(() => result.current.onScrollPosition(top))

    scroll(503)
    expect(result.current.hidden).toBe(true)
    // Jitter moves the actual offset away from the turning point.
    scroll(500)
    act(() => result.current.resume())
    expect(result.current.hidden).toBe(false)

    // No resize scroll: swiping up must not hide.
    act(() => result.current.onUserInput())
    scroll(470)
    expect(result.current.hidden).toBe(false)
    scroll(490)
    expect(result.current.hidden).toBe(true)

    // A delayed resize scroll is ignored until the next input.
    act(() => result.current.resume())
    scroll(600)
    expect(result.current.hidden).toBe(false)
    act(() => result.current.onUserInput())
    scroll(580)
    expect(result.current.hidden).toBe(false)
    scroll(595)
    expect(result.current.hidden).toBe(true)
  })

  it("stays visible when disabled (e.g. sheet open) and reveals via show()", () => {
    const { result, rerender } = renderHook(
      ({ disabled }: { disabled: boolean }) => useIslandVisibility({ disabled }),
      { initialProps: { disabled: false } },
    )
    act(() => result.current.onScrollPosition(0))
    act(() => result.current.onScrollPosition(80))
    expect(result.current.hidden).toBe(true)

    rerender({ disabled: true })
    expect(result.current.hidden).toBe(false)

    act(() => result.current.onScrollPosition(200))
    expect(result.current.hidden).toBe(false)

    rerender({ disabled: false })
    act(() => result.current.onScrollPosition(250))
    expect(result.current.hidden).toBe(true)

    act(() => result.current.show())
    expect(result.current.hidden).toBe(false)
  })
})
