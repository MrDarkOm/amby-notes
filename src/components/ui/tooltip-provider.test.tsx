// @vitest-environment happy-dom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { useSettingsStore } from "@/components/workspace/use-settings-store"
import { HelpHint } from "./help-hint"
import { IconButton } from "./icon-button"
import { TooltipProvider } from "./tooltip-provider"
import { tooltipRepeatsVisibleText } from "./tooltip-text"

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe("TooltipProvider", () => {
  it("leaves a title the rich editor drew, and promotes one on a control inside a node view", () => {
    const { container } = render(
      <>
        <div className="ProseMirror" contentEditable suppressContentEditableWarning>
          <p>
            <a href="https://example.com" title="Link title">
              text
            </a>
            <span contentEditable={false}>
              <button title="Resize">resize</button>
            </span>
          </p>
        </div>
        <TooltipProvider />
      </>,
    )
    // Changing a link the editor drew makes it draw the link again: a note with several
    // titled links around images never stopped redrawing.
    const link = container.querySelector("a") as HTMLAnchorElement
    expect(link.getAttribute("title")).toBe("Link title")
    expect(link.dataset.ambyTooltip).toBeUndefined()

    const control = container.querySelector("button") as HTMLButtonElement
    expect(control.hasAttribute("title")).toBe(false)
    expect(control.dataset.ambyTooltip).toBe("Resize")
  })

  it("leaves titles in a read-only rich editor as well", () => {
    const { container } = render(
      <>
        <div className="ProseMirror" contentEditable={false}>
          <p>
            <a href="https://example.com" title="Link title">
              text
            </a>
          </p>
        </div>
        <TooltipProvider />
      </>,
    )
    expect(container.querySelector("a")?.getAttribute("title")).toBe("Link title")
  })

  it("keeps the accessible name in step with a title that changes", async () => {
    const Toggle = ({ locked }: { locked: boolean }) => (
      <>
        <button id="lock" title={locked ? "Edit mode" : "View mode"}>
          x
        </button>
        <button id="named" aria-label="Own name" title={locked ? "B" : "A"}>
          y
        </button>
        <TooltipProvider />
      </>
    )
    const { container, rerender } = render(<Toggle locked={false} />)
    const lock = container.querySelector("#lock") as HTMLButtonElement
    const named = container.querySelector("#named") as HTMLButtonElement
    expect(lock.getAttribute("aria-label")).toBe("View mode")

    rerender(<Toggle locked />)
    await act(async () => {
      await Promise.resolve()
    })
    expect(lock.dataset.ambyTooltip).toBe("Edit mode")
    expect(lock.getAttribute("aria-label")).toBe("Edit mode")
    expect(named.dataset.ambyTooltip).toBe("B")
    expect(named.getAttribute("aria-label")).toBe("Own name")
  })

  it("shows the lines after the first one smaller and muted", () => {
    vi.useFakeTimers()
    const { container } = render(
      <>
        <button title={"Обновить\nОбновлено: вчера"}>x</button>
        <TooltipProvider />
      </>,
    )
    fireEvent.pointerOver(container.querySelector("button") as HTMLButtonElement)
    act(() => vi.advanceTimersByTime(1000))
    const tooltip = screen.getByRole("tooltip")
    const second = tooltip.querySelector("span.block") as HTMLElement
    expect(second.textContent).toBe("Обновлено: вчера")
    expect(second.className).toContain("text-[11px]")
    expect(tooltip.textContent).toContain("Обновить")
  })

  it("shows the icon button shortcut using a key element", () => {
    vi.useFakeTimers()
    render(
      <>
        <IconButton label="Search" shortcut="⌘ K">
          <svg />
        </IconButton>
        <TooltipProvider />
      </>,
    )
    fireEvent.pointerOver(screen.getByRole("button", { name: "Search" }))
    act(() => vi.advanceTimersByTime(1000))
    const tooltip = screen.getByRole("tooltip")
    expect(tooltip.textContent).toContain("Search")
    expect(tooltip.querySelector("kbd")?.textContent).toBe("⌘ K")
  })

  it("dismisses a tooltip when its trigger starts an interaction", async () => {
    vi.useFakeTimers()
    const { container } = render(
      <>
        <button title="Настройки">
          <svg aria-hidden="true" />
        </button>
        <TooltipProvider />
      </>,
    )
    const trigger = container.querySelector("button") as HTMLButtonElement

    fireEvent.pointerOver(trigger)
    act(() => vi.advanceTimersByTime(1000))
    expect(screen.getByRole("tooltip").textContent).toBe("Настройки")

    vi.useRealTimers()
    fireEvent.pointerDown(trigger)
    await vi.waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull())
  })

  it("dismisses a tooltip when the window loses focus", async () => {
    vi.useFakeTimers()
    const { container } = render(
      <>
        <button title="Поиск">
          <svg aria-hidden="true" />
        </button>
        <TooltipProvider />
      </>,
    )
    const trigger = container.querySelector("button") as HTMLButtonElement

    fireEvent.pointerOver(trigger)
    act(() => vi.advanceTimersByTime(1000))
    expect(screen.getByRole("tooltip").textContent).toBe("Поиск")

    vi.useRealTimers()
    fireEvent(window, new Event("blur"))
    await vi.waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull())
  })

  it("does not reopen a tooltip when a click focuses the trigger, but allows keyboard focus", () => {
    vi.useFakeTimers()
    const { container } = render(
      <>
        <button title="Настройки">
          <svg aria-hidden="true" />
        </button>
        <TooltipProvider />
      </>,
    )
    const trigger = container.querySelector("button") as HTMLButtonElement
    vi.spyOn(trigger, "matches").mockImplementation((selector) => selector === ":focus-visible")

    fireEvent.pointerDown(trigger)
    fireEvent.focusIn(trigger)
    act(() => vi.advanceTimersByTime(1000))
    expect(screen.queryByRole("tooltip")).toBeNull()

    fireEvent.keyDown(document, { key: "Tab" })
    fireEvent.focusIn(trigger)
    act(() => vi.advanceTimersByTime(1000))
    expect(screen.getByRole("tooltip").textContent).toBe("Настройки")
  })

  it("positions tooltips at bottom by default", () => {
    vi.useFakeTimers()
    const { container } = render(
      <>
        <button id="toolbar-btn" title="Новая заметка">
          Новая
        </button>
        <TooltipProvider />
      </>,
    )

    const toolbarBtn = container.querySelector("#toolbar-btn") as HTMLButtonElement
    vi.spyOn(toolbarBtn, "getBoundingClientRect").mockReturnValue({
      left: 100,
      right: 180,
      top: 20,
      bottom: 50,
      width: 80,
      height: 30,
      x: 100,
      y: 20,
      toJSON: () => {},
    })

    fireEvent.pointerOver(toolbarBtn)
    act(() => vi.advanceTimersByTime(1000))
    const tooltip = screen.getByRole("tooltip")
    expect(tooltip.textContent).toBe("Новая заметка")
    // Top should be below the button: bottom (50) + TOOLTIP_GAP (10) = 60px
    expect(tooltip.style.top).toBe("60px")
  })

  it("respects activity-button side positioning", () => {
    vi.useFakeTimers()
    const { container } = render(
      <>
        <button
          id="activity-btn"
          className="amby-activity-button"
          data-activity-button="files"
          data-tooltip-side="right"
          title="Файлы"
        >
          <svg aria-hidden="true" />
        </button>
        <TooltipProvider />
      </>,
    )

    const activityBtn = container.querySelector("#activity-btn") as HTMLButtonElement
    vi.spyOn(activityBtn, "getBoundingClientRect").mockReturnValue({
      left: 10,
      right: 42,
      top: 100,
      bottom: 132,
      width: 32,
      height: 32,
      x: 10,
      y: 100,
      toJSON: () => {},
    })

    fireEvent.pointerOver(activityBtn)
    act(() => vi.advanceTimersByTime(1000))
    const sideTooltip = screen.getByRole("tooltip")
    expect(sideTooltip.textContent).toBe("Файлы")
    // Right side: right (42) + TOOLTIP_GAP (10) = 52px
    expect(sideTooltip.style.left).toBe("52px")
  })

  it("keeps right-edge tooltips bounded within screen without overflow", () => {
    vi.useFakeTimers()
    const { container } = render(
      <>
        <button id="focus-exit-btn" title="Выйти из фокуса">
          Exit
        </button>
        <TooltipProvider />
      </>,
    )

    const btn = container.querySelector("#focus-exit-btn") as HTMLButtonElement
    // Simulate window.innerWidth = 1200
    vi.stubGlobal("innerWidth", 1200)

    vi.spyOn(btn, "getBoundingClientRect").mockReturnValue({
      left: 1160,
      right: 1188,
      top: 10,
      bottom: 38,
      width: 28,
      height: 28,
      x: 1160,
      y: 10,
      toJSON: () => {},
    })

    fireEvent.pointerOver(btn)
    act(() => vi.advanceTimersByTime(1000))
    const tooltip = screen.getByRole("tooltip")
    expect(tooltip.textContent).toBe("Выйти из фокуса")

    // Tooltip left should not push it outside the window (1200 - 12)
    const leftPx = parseFloat(tooltip.style.left)
    expect(leftPx).toBeLessThanOrEqual(1200 - 12)
    expect(leftPx).toBeGreaterThanOrEqual(12)
    expect(tooltip.style.top).toBe("48px") // 38 + 10
  })

  it("cancels pending tooltip when pointer moves away before timer fires", () => {
    vi.useFakeTimers()
    const { container } = render(
      <>
        <button id="hover-me" title="Подсказка">
          Кнопка
        </button>
        <div id="whitespace">Пусто</div>
        <TooltipProvider />
      </>,
    )

    const btn = container.querySelector("#hover-me") as HTMLButtonElement
    const whitespace = container.querySelector("#whitespace") as HTMLDivElement

    fireEvent.pointerOver(btn)
    act(() => vi.advanceTimersByTime(500))

    // Move pointer away onto whitespace before 1000ms completes
    fireEvent.pointerOut(btn, { relatedTarget: whitespace })
    act(() => vi.advanceTimersByTime(600))

    // Tooltip should never have appeared
    expect(screen.queryByRole("tooltip")).toBeNull()
  })

  it("does not show tooltip on programmatic focus when not matching :focus-visible", () => {
    vi.useFakeTimers()
    const { container } = render(
      <>
        <button id="prog-btn" title="Подсказка">
          Кнопка
        </button>
        <TooltipProvider />
      </>,
    )

    const btn = container.querySelector("#prog-btn") as HTMLButtonElement
    fireEvent.focusIn(btn)
    act(() => vi.advanceTimersByTime(1200))

    expect(screen.queryByRole("tooltip")).toBeNull()
  })

  it("skips a tooltip that only repeats text shown in full, but keeps one that adds detail", () => {
    vi.useFakeTimers()
    const { container } = render(
      <>
        <button id="same" title="Настройки">
          Настройки
        </button>
        <button id="more" title="Открыть настройки приложения">
          Настройки
        </button>
        <TooltipProvider />
      </>,
    )
    fireEvent.pointerOver(container.querySelector("#same") as HTMLElement)
    act(() => vi.advanceTimersByTime(1000))
    expect(screen.queryByRole("tooltip")).toBeNull()

    fireEvent.pointerOver(container.querySelector("#more") as HTMLElement)
    act(() => vi.advanceTimersByTime(1000))
    expect(screen.getByRole("tooltip").textContent).toBe("Открыть настройки приложения")
    vi.useRealTimers()
  })

  it("keeps a tooltip that repeats text cut off by an ellipsis", () => {
    const button = document.createElement("button")
    const label = document.createElement("span")
    label.textContent = "Очень длинное название заметки"
    label.style.overflow = "hidden"
    Object.defineProperty(label, "scrollWidth", { value: 300 })
    Object.defineProperty(label, "clientWidth", { value: 120 })
    button.append(label)
    document.body.append(button)
    expect(tooltipRepeatsVisibleText(button, "Очень длинное название заметки")).toBe(false)
    label.style.overflow = "visible"
    expect(tooltipRepeatsVisibleText(button, "Очень длинное название заметки")).toBe(true)
    button.remove()
  })

  it("answers a question mark at once and on a press, even with tooltips off", () => {
    vi.useFakeTimers()
    const before = useSettingsStore.getState().prefs
    useSettingsStore.setState({ prefs: { ...before, tooltipDelayMs: -1 } })
    try {
      render(
        <>
          <HelpHint text="What it does" />
          <IconButton label="Plain" />
          <TooltipProvider />
        </>,
      )
      const help = screen.getByRole("img", { name: "What it does" })
      fireEvent.pointerOver(help)
      act(() => vi.advanceTimersByTime(200))
      expect(screen.getByRole("tooltip").textContent).toContain("What it does")
      fireEvent.pointerDown(help)
      fireEvent.click(help)
      act(() => vi.advanceTimersByTime(200))
      expect(screen.getAllByRole("tooltip").pop()!.textContent).toContain("What it does")
    } finally {
      useSettingsStore.setState({ prefs: before })
    }
  })
})
