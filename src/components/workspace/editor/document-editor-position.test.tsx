// @vitest-environment happy-dom
// Phone: the caret and the scroll offset of a note come back after a remount, after the app was
// backgrounded and killed, and after a relaunch. Desktop keeps its behaviour.
import { cleanup, render } from "@testing-library/react"
import { act } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import i18n from "@/lib/i18n"
import { DocumentEditor, type Document } from "./document-editor"
import type { DocumentBodyProps } from "./document-body"
import { EditorSurfaceProfileContext, type EditorSurfaceProfile } from "./editor-surface-profile"
import { useDocStore } from "../use-doc-store"
import { useVaultStore } from "../use-vault-store"
import { useViewStateStore } from "../use-view-state-store"
import { captureAllViewPositions } from "./view-position"

const rendered = vi.hoisted(() => ({
  bodies: [] as DocumentBodyProps[],
  selection: { from: 0, to: 0 },
}))
vi.mock("./document-header", () => ({ DocumentHeader: () => <header /> }))
vi.mock("./document-actions", () => ({
  FilePickerModal: () => null,
  LayerConfirmDialog: () => null,
}))
vi.mock("./document-body", () => ({
  DocumentBody: (props: DocumentBodyProps) => {
    rendered.bodies.push(props)
    const ref = props.editorRef as { current: unknown } | undefined
    if (ref) {
      ref.current = { flush: () => {}, getMarkdownSelection: () => rendered.selection }
    }
    return <main className="ProseMirror" tabIndex={0} />
  },
}))

const PATH = "/vault/idea.md"
const TEXT = "# Idea\n\nFirst paragraph here.\n\nSecond paragraph, much longer.\n"
const note = (content = TEXT): Document => ({
  id: PATH,
  title: "idea",
  content,
  path: PATH,
  modified: "",
  wordCount: 1,
})

function mount(profile: EditorSurfaceProfile, document = note(), onScroll = vi.fn()) {
  const view = render(
    <EditorSurfaceProfileContext.Provider value={profile}>
      <DocumentEditor document={document} onScrollPositionChange={onScroll} />
    </EditorSurfaceProfileContext.Provider>,
  )
  return { ...view, onScroll }
}
const latest = () => rendered.bodies[rendered.bodies.length - 1]!

beforeEach(async () => {
  await i18n.changeLanguage("en")
  useVaultStore.setState({ vault: "/vault" })
  useDocStore.setState({ openDocs: {}, externalConflicts: {} })
  useViewStateStore.setState({ viewPositions: {} })
  rendered.selection = { from: 0, to: 0 }
  vi.useFakeTimers()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  rendered.bodies.length = 0
})

describe("note position on the phone", () => {
  it("gives the saved caret to the editor when the note mounts", () => {
    const at = TEXT.indexOf("much")
    useViewStateStore.getState().setViewPosition(PATH, {
      selection: { from: at, to: at, context: TEXT.slice(at - 24, at) },
    })
    mount("touch")
    expect(latest().editorSelection).toEqual({ from: at, to: at })
  })

  it("moves a saved caret to the start of its block when the note changed under it", () => {
    const at = TEXT.indexOf("much")
    useViewStateStore.getState().setViewPosition(PATH, {
      selection: { from: at, to: at, context: TEXT.slice(at - 24, at) },
    })
    const edited = TEXT.replace("Second paragraph, ", "Rewritten, ")
    mount("touch", note(edited))
    const start = edited.indexOf("Rewritten")
    expect(latest().editorSelection).toEqual({ from: start, to: start })
  })

  it("records the scroll offset and keeps telling the workspace", () => {
    const { onScroll } = mount("touch")
    act(() => latest().onScrollPositionChange?.(480))
    expect(onScroll).toHaveBeenCalledWith(480)
    expect(useViewStateStore.getState().viewPositions[PATH]?.scrollTop).toBe(480)
  })

  const scrollTo = (position: number) => act(() => latest().onScrollPositionChange?.(position))
  const savedScroll = () => useViewStateStore.getState().viewPositions[PATH]?.scrollTop
  const settle = () => act(() => vi.advanceTimersByTime(500))
  function countWrites() {
    const writes = { count: 0 }
    const stop = useViewStateStore.subscribe((state, previous) => {
      if (state.viewPositions !== previous.viewPositions) writes.count++
    })
    return { writes, stop }
  }

  it("coalesces a burst of scroll events and keeps the final offset", () => {
    const { onScroll } = mount("touch")
    const record = latest().onScrollPositionChange
    const { writes, stop } = countWrites()
    for (let i = 1; i <= 60; i++) scrollTo(i)
    expect(onScroll).toHaveBeenCalledTimes(60)
    expect(savedScroll()).toBe(1)
    expect(writes.count).toBe(1)
    settle()
    expect(savedScroll()).toBe(60)
    expect(writes.count).toBe(2)
    expect(latest().onScrollPositionChange).toBe(record)
    stop()
  })

  it("writes during a continuous scroll, not only after it stops", () => {
    mount("touch")
    for (let i = 1; i <= 30; i++) {
      scrollTo(i)
      act(() => vi.advanceTimersByTime(16))
    }
    expect(savedScroll()).toBeGreaterThan(20)
  })

  it("flushes the latest offset when the app is hidden", () => {
    mount("touch")
    scrollTo(10)
    scrollTo(90)
    act(() => captureAllViewPositions())
    expect(savedScroll()).toBe(90)
  })

  it("flushes the latest offset on unmount", () => {
    const view = mount("touch")
    scrollTo(10)
    scrollTo(90)
    view.unmount()
    expect(savedScroll()).toBe(90)
  })

  it("flushes the latest offset to the old note on a document switch", () => {
    const view = mount("touch")
    scrollTo(10)
    scrollTo(90)
    view.rerender(
      <EditorSurfaceProfileContext.Provider value="touch">
        <DocumentEditor document={{ ...note(), id: "/vault/other.md", path: "/vault/other.md" }} />
      </EditorSurfaceProfileContext.Provider>,
    )
    expect(savedScroll()).toBe(90)
    expect(useViewStateStore.getState().viewPositions["/vault/other.md"]).toBeUndefined()
  })

  it("keeps a queued offset across a caret capture", () => {
    const view = mount("touch")
    scrollTo(10)
    view.container.querySelector<HTMLElement>(".ProseMirror")!.focus()
    act(() => {
      document.dispatchEvent(new Event("selectionchange"))
    })
    act(() => captureAllViewPositions())
    scrollTo(90)
    settle()
    expect(savedScroll()).toBe(90)
  })

  it.each([
    ["the note is deleted or renamed", () => useViewStateStore.getState().applyMutation([PATH])],
    ["the state is cleared", () => useViewStateStore.setState({ viewPositions: {} })],
    ["the vault changes", () => useVaultStore.setState({ vault: "/elsewhere" })],
  ])("drops a queued offset and a pending caret when %s", (_case, reset) => {
    const view = mount("touch")
    scrollTo(10)
    scrollTo(90)
    view.container.querySelector<HTMLElement>(".ProseMirror")!.focus()
    act(() => {
      document.dispatchEvent(new Event("selectionchange"))
    })
    act(() => {
      reset()
    })
    const after = useViewStateStore.getState().viewPositions
    act(() => captureAllViewPositions())
    settle()
    view.unmount()
    expect(useViewStateStore.getState().viewPositions).toBe(after)
  })

  it("records the caret once it settles, and right away when the app is hidden", () => {
    const view = mount("touch")
    const prose = view.container.querySelector<HTMLElement>(".ProseMirror")!
    prose.focus()
    rendered.selection = { from: 9, to: 9 }
    act(() => {
      document.dispatchEvent(new Event("selectionchange"))
    })
    expect(useViewStateStore.getState().viewPositions[PATH]).toBeUndefined()
    act(() => {
      vi.advanceTimersByTime(500)
    })
    expect(useViewStateStore.getState().viewPositions[PATH]?.selection).toEqual({
      from: 9,
      to: 9,
      context: TEXT.slice(0, 9),
    })
    rendered.selection = { from: 20, to: 24 }
    act(() => captureAllViewPositions())
    expect(useViewStateStore.getState().viewPositions[PATH]?.selection?.from).toBe(20)
  })

  it("does not overwrite a saved caret with the editor's initial one before the person moves it", () => {
    useViewStateStore.getState().setViewPosition(PATH, {
      selection: { from: 12, to: 12, context: TEXT.slice(0, 12) },
    })
    mount("touch")
    rendered.selection = { from: 0, to: 0 }
    act(() => captureAllViewPositions())
    expect(useViewStateStore.getState().viewPositions[PATH]?.selection?.from).toBe(12)
  })

  it("keeps the desktop editor out of it", () => {
    useViewStateStore.getState().setViewPosition(PATH, {
      selection: { from: 5, to: 5, context: TEXT.slice(0, 5) },
    })
    const { onScroll } = mount("desktop")
    expect(latest().editorSelection).toBeNull()
    expect(latest().onScrollPositionChange).toBe(onScroll)
  })
})
