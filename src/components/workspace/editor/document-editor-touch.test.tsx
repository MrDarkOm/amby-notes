// @vitest-environment happy-dom
// Touch profile: the shell draws the chrome, so the editor hides its header and floating controls
// and publishes what they would have shown to the mobile chrome store.
import { cleanup, render, screen } from "@testing-library/react"
import { act } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import i18n from "@/lib/i18n"
import { DocumentEditor, type Document } from "./document-editor"
import type { DocumentBodyProps } from "./document-body"
import { EditorSurfaceProfileContext, type EditorSurfaceProfile } from "./editor-surface-profile"
import { useMobileChromeStore } from "../mobile/mobile-chrome-store"
import { useDocStore } from "../use-doc-store"
import { useVaultStore } from "../use-vault-store"
import { useNoteNoticesStore } from "../note-notices/use-note-notices-store"
import { useSyncNoticesStore } from "../sync/use-sync-notices-store"

const rendered = vi.hoisted(() => ({
  bodies: [] as DocumentBodyProps[],
  undo: vi.fn(),
  redo: vi.fn(),
}))
vi.mock("./document-header", () => ({ DocumentHeader: () => <header data-testid="header" /> }))
vi.mock("./document-actions", () => ({
  FilePickerModal: () => null,
  LayerConfirmDialog: () => null,
}))
vi.mock("./document-body", () => ({
  DocumentBody: (props: DocumentBodyProps) => {
    rendered.bodies.push(props)
    const ref = props.editorRef as { current: unknown } | undefined
    if (ref) ref.current = { undo: rendered.undo, redo: rendered.redo, flush: () => {} }
    return <main data-testid="body">{props.notices}</main>
  },
}))

const PATH = "/vault/Заметки/идея.md"
const note = (): Document => ({
  id: PATH,
  title: "идея",
  content: "текст",
  path: PATH,
  modified: "",
  wordCount: 1,
})

function mount(profile: EditorSurfaceProfile, extra: { hideNavigation?: boolean } = {}) {
  return render(
    <EditorSurfaceProfileContext.Provider value={profile}>
      <DocumentEditor document={note()} {...extra} />
    </EditorSurfaceProfileContext.Provider>,
  )
}

beforeEach(async () => {
  await i18n.changeLanguage("en")
  useVaultStore.setState({ vault: "/vault" })
  useDocStore.setState({ openDocs: {}, externalConflicts: {} })
  useSyncNoticesStore.setState(useSyncNoticesStore.getInitialState())
  useNoteNoticesStore.setState(useNoteNoticesStore.getInitialState())
  useMobileChromeStore.getState().reset()
  rendered.undo.mockClear()
  rendered.redo.mockClear()
})
afterEach(() => {
  cleanup()
  rendered.bodies.length = 0
})

describe("DocumentEditor touch profile", () => {
  it("opens a note the phone cannot draw as source and refuses the visual editor for it", () => {
    const changeMode = vi.fn()
    const last = () => rendered.bodies[rendered.bodies.length - 1]!
    const large = { ...note(), content: "строка\n".repeat(40_001) }
    const mountLarge = (profile: EditorSurfaceProfile) =>
      render(
        <EditorSurfaceProfileContext.Provider value={profile}>
          <DocumentEditor document={large} viewMode="live" onViewModeChange={changeMode} />
        </EditorSurfaceProfileContext.Provider>,
      )
    mountLarge("touch")
    expect(rendered.bodies.every((body) => body.viewMode === "source")).toBe(true)
    expect(last().isLocked).toBe(false)
    expect(screen.getByText(i18n.t("workspace.tooLargeForPhone"))).toBeTruthy()
    act(() => last().onViewModeChange("live"))
    expect(changeMode).not.toHaveBeenCalled()

    cleanup()
    rendered.bodies.length = 0
    mountLarge("desktop")
    expect(last().viewMode).toBe("live")
  })

  it("renders no header and publishes title, menu, notices and undo/redo", () => {
    mount("touch")
    expect(screen.queryByTestId("header")).toBeNull()
    const chrome = useMobileChromeStore.getState()
    expect(chrome.title).toBe("идея")
    expect(chrome.menuGroups.length).toBeGreaterThan(0)
    expect(chrome.notices).not.toBeNull()
    chrome.undo?.()
    chrome.redo?.()
    expect(rendered.undo).toHaveBeenCalledTimes(1)
    expect(rendered.redo).toHaveBeenCalledTimes(1)
  })

  it("publishes canUndo/canRedo reported by the body after a transaction", () => {
    mount("touch")
    expect(useMobileChromeStore.getState().canUndo).toBe(false)
    const body = rendered.bodies[rendered.bodies.length - 1]!
    act(() => body.onHistoryChange?.({ canUndo: true, canRedo: false }))
    expect(useMobileChromeStore.getState().canUndo).toBe(true)
    expect(useMobileChromeStore.getState().canRedo).toBe(false)
    const latest = rendered.bodies[rendered.bodies.length - 1]!
    act(() => latest.onHistoryChange?.({ canUndo: true, canRedo: true }))
    expect(useMobileChromeStore.getState().canRedo).toBe(true)
  })

  it("resets the store when the editor unmounts", () => {
    const { unmount } = mount("touch")
    expect(useMobileChromeStore.getState().title).toBe("идея")
    unmount()
    expect(useMobileChromeStore.getState().title).toBeNull()
  })

  it("does not publish from a hidden (non-primary) editor", () => {
    mount("touch", { hideNavigation: true })
    expect(useMobileChromeStore.getState().title).toBeNull()
  })

  it("keeps the desktop header and publishes nothing under the desktop profile", () => {
    mount("desktop")
    expect(screen.getByTestId("header")).toBeTruthy()
    expect(useMobileChromeStore.getState().title).toBeNull()
    expect(rendered.bodies[rendered.bodies.length - 1]?.onHistoryChange).toBeUndefined()
  })
})
