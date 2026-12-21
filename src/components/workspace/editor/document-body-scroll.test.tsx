// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import i18n from "@/lib/i18n"
import { DocumentBody, type DocumentBodyProps } from "./document-body"

const platformMock = vi.hoisted(() => ({ mobile: false }))
vi.mock("@/lib/platform", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/platform")>()
  return { ...original, isMobileShell: () => platformMock.mobile }
})
vi.mock("../tiptap/TiptapEditor", () => ({
  TiptapEditor: () => <div className="ProseMirror" style={{ height: 2000 }} />,
}))
vi.mock("./document-title", () => ({ DocumentTitle: () => null }))
vi.mock("./document-area-controls", () => ({ DocumentAreaControls: () => null }))

function makeProps(overrides: Partial<DocumentBodyProps> = {}): DocumentBodyProps {
  return {
    docId: "note-1",
    docTitle: "Long",
    docPath: "/vault/Long.md",
    docModified: "",
    content: "# Long\n\nBody\n",
    onContentChange: vi.fn(),
    activeLayer: "editor",
    viewMode: "live",
    onViewModeChange: vi.fn(),
    contentWidth: "normal",
    onContentWidthChange: vi.fn(),
    isLocked: false,
    onToggleLock: vi.fn(),
    editingTitle: false,
    onEditingTitleChange: vi.fn(),
    nestedNotes: [],
    nestedNotesPlacement: "top",
    canvasEnabled: false,
    sketchEnabled: false,
    editorSelection: null,
    onEditorSelectionChange: vi.fn(),
    editorRef: {
      current: {
        focus: () => {},
        undo: () => {},
        redo: () => {},
        flush: () => {},
        appendMissingHeadings: () => "unchanged",
        getMarkdownSelection: () => null,
      },
    },
    viewModeMenuOpen: false,
    onViewModeMenuOpenChange: vi.fn(),
    scrollPositionKey: "note-1",
    scrollPosition: 0,
    ...overrides,
  }
}

function getScroller(container: HTMLElement): HTMLElement {
  const el = container.querySelector<HTMLElement>(".amby-editor-scroll")!
  Object.defineProperty(el, "clientHeight", { configurable: true, value: 400 })
  Object.defineProperty(el, "scrollHeight", { configurable: true, value: 5000 })
  Object.defineProperty(el, "offsetParent", { configurable: true, value: document.body })
  return el
}

beforeEach(async () => {
  await i18n.changeLanguage("en")
  platformMock.mobile = false
  vi.useFakeTimers()
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe("DocumentBody scrollPosition restore and echo guard", () => {
  it("ignores stale scrollPosition echoes during active scrolling", () => {
    const onScroll = vi.fn()
    const view = render(<DocumentBody {...makeProps({ onScrollPositionChange: onScroll })} />)
    const scroller = getScroller(view.container)
    // Let the initial mount restore rAF settle before user scrolling begins.
    act(() => vi.advanceTimersByTime(20))

    // User scrolls forward to 1200, then 1500.
    scroller.scrollTop = 1200
    fireEvent.scroll(scroller)
    scroller.scrollTop = 1500
    fireEvent.scroll(scroller)
    expect(onScroll).toHaveBeenLastCalledWith(1500)

    // Stale throttled echo (1200) arrives while user is already at 1500.
    view.rerender(
      <DocumentBody {...makeProps({ scrollPosition: 1200, onScrollPositionChange: onScroll })} />,
    )
    act(() => vi.advanceTimersByTime(32))
    expect(scroller.scrollTop).toBe(1500)
  })

  it("restores scrollPosition on note switch and does not leak the old note offset when undefined", () => {
    const view = render(
      <DocumentBody {...makeProps({ scrollPositionKey: "a", scrollPosition: 300 })} />,
    )
    const scroller = getScroller(view.container)
    expect(scroller.scrollTop).toBe(300)

    scroller.scrollTop = 900
    fireEvent.scroll(scroller)

    // Switch to note "b" with saved offset 450.
    view.rerender(<DocumentBody {...makeProps({ scrollPositionKey: "b", scrollPosition: 450 })} />)
    expect(scroller.scrollTop).toBe(450)

    // Switch to note "c" with no saved offset -> resets to 0, not 450 or 900.
    view.rerender(
      <DocumentBody {...makeProps({ scrollPositionKey: "c", scrollPosition: undefined })} />,
    )
    expect(scroller.scrollTop).toBe(0)
  })

  it("preserves the latest scrolled offset across layer switches even if scrollPosition is stale", () => {
    const view = render(<DocumentBody {...makeProps({ scrollPosition: 200 })} />)
    const scroller = getScroller(view.container)
    act(() => vi.advanceTimersByTime(20))

    scroller.scrollTop = 1400
    fireEvent.scroll(scroller)

    // Switch to database layer with stale scrollPosition still at 200.
    view.rerender(<DocumentBody {...makeProps({ activeLayer: "database", scrollPosition: 200 })} />)
    // Return to editor layer -> restores 1400, not stale 200.
    view.rerender(<DocumentBody {...makeProps({ activeLayer: "editor", scrollPosition: 200 })} />)
    expect(scroller.scrollTop).toBe(1400)
  })

  it("applies a genuine late scrollPosition before the user scrolls", () => {
    const view = render(<DocumentBody {...makeProps({ scrollPosition: undefined })} />)
    const scroller = getScroller(view.container)
    expect(scroller.scrollTop).toBe(0)

    // Simulated async hydration arriving before any user scroll.
    view.rerender(<DocumentBody {...makeProps({ scrollPosition: 620 })} />)
    expect(scroller.scrollTop).toBe(620)
  })

  it("keeps mobile retry restore and stops immediately on touchstart without echoing back", () => {
    platformMock.mobile = true
    const view = render(<DocumentBody {...makeProps({ scrollPosition: 700 })} />)
    const scroller = getScroller(view.container)

    // Simulate layout clamping scrollTop to 200 initially, then growing tall enough.
    let cap = 200
    let top = 200
    Object.defineProperty(scroller, "scrollTop", {
      configurable: true,
      get: () => top,
      set: (value: number) => {
        top = Math.min(value, cap)
      },
    })

    // Re-trigger initial key restore with capped scroller.
    view.rerender(<DocumentBody {...makeProps({ scrollPositionKey: "m1", scrollPosition: 700 })} />)
    expect(top).toBe(200)
    cap = 5000
    act(() => vi.advanceTimersByTime(20))
    expect(top).toBe(700)

    // Touch interrupts retry and user scrolls forward; stale echo must not revert.
    view.rerender(<DocumentBody {...makeProps({ scrollPositionKey: "m2", scrollPosition: 800 })} />)
    fireEvent.touchStart(scroller)
    top = 1100
    fireEvent.scroll(scroller)
    view.rerender(<DocumentBody {...makeProps({ scrollPositionKey: "m2", scrollPosition: 800 })} />)
    act(() => vi.advanceTimersByTime(50))
    expect(top).toBe(1100)
  })
})
