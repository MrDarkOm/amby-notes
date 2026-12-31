// @vitest-environment happy-dom
// A picture or a file that could not be added is said in the note it was added to, not in the bell.
import { Editor } from "@tiptap/core"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const storage = vi.hoisted(() => ({
  pickAssetFile: vi.fn(),
  importAsset: vi.fn(),
  importAssetBytes: vi.fn(),
}))
vi.mock("@/lib/storage", async (original) => ({
  ...(await original<typeof import("@/lib/storage")>()),
  ...storage,
  isTauri: () => true,
}))
const webview = vi.hoisted(() => ({
  drop: null as ((event: unknown) => Promise<void>) | null,
}))
vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({
    onDragDropEvent: async (handler: (event: unknown) => Promise<void>) => {
      webview.drop = handler
      return () => {}
    },
  }),
}))

import i18n from "@/lib/i18n"
import { NoteNotices } from "../note-notices/note-notices"
import { useNoteNoticesStore } from "../note-notices/use-note-notices-store"
import { useAppNoticesStore } from "../notices/use-app-notices-store"
import { setAssetContext } from "./asset-resolver"
import { getSlashItems } from "./block-insert-items"
import { replaceImageAt } from "./image-commands"
import { bindTauriFileDrop, MediaDrop } from "./media-drop"
import { schemaExtensions } from "./schema"

const NOTE = { vaultPath: "/vault", notePath: "/vault/note.md", noteId: "n1" }
const FULL = new Error("No space left on device")
let editor: Editor

const card = () => useNoteNoticesStore.getState().mediaRefused.n1
const bell = () => useAppNoticesStore.getState().notices
const item = (id: string) => getSlashItems().find((candidate) => candidate.id === id)!
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)))
const text = () => editor.getText().trim()

function pasteFiles(...files: File[]) {
  const event = new Event("paste", { bubbles: true, cancelable: true })
  Object.defineProperty(event, "clipboardData", {
    value: { files, items: [], types: ["Files"], getData: () => "" },
  })
  editor.view.dom.dispatchEvent(event)
}

beforeEach(() => {
  for (const mock of Object.values(storage)) mock.mockReset()
  storage.pickAssetFile.mockResolvedValue("picked-asset:1")
  useAppNoticesStore.setState({ notices: [] })
  useNoteNoticesStore.setState({ mediaRefused: {} })
  editor = new Editor({
    element: document.body.appendChild(document.createElement("div")),
    extensions: [...schemaExtensions, MediaDrop],
    content: "<p>text</p>",
  })
  setAssetContext(editor, NOTE)
})
afterEach(() => {
  cleanup()
  editor.destroy()
  document.body.innerHTML = ""
})

describe("a picture or a file that could not be added", () => {
  it.each([
    ["image-local", "editorToolbar.imageAddFailed"],
    ["file-local", "editorToolbar.fileFailed"],
  ])("%s says it on the note, and the bell stays quiet", async (id, titleKey) => {
    storage.importAsset.mockRejectedValue(FULL)
    render(<NoteNotices document={{ id: "n1", path: NOTE.notePath }} warningKey={null} />)
    await act(async () => {
      await item(id).inline(editor, NOTE as never)
    })
    const strip = screen.getByTestId("note-notices-strip")
    expect(strip.textContent).toContain(i18n.t(titleKey))
    expect(bell()).toEqual([])

    fireEvent.click(strip)
    const shown = screen.getByTestId("note-notice-media-refused")
    expect(shown.textContent).toContain(i18n.t("notices.app.notAddedLine"))
    fireEvent.click(screen.getByRole("button", { name: i18n.t("common.close") }))
    expect(card()).toBeUndefined()
  })

  it("goes away when the next attempt works, and a repeated failure is news again", async () => {
    storage.importAsset.mockRejectedValue(FULL)
    await item("image-local").inline(editor, NOTE as never)
    const first = card()
    await item("image-local").inline(editor, NOTE as never)
    expect(card()?.serial).not.toBe(first?.serial)
    storage.importAsset.mockResolvedValue({ kind: "image", relPath: "assets/a.png", fileName: "a" })
    await item("image-local").inline(editor, NOTE as never)
    expect(card()).toBeUndefined()
  })

  it("is said for a replacement too", async () => {
    storage.importAsset.mockRejectedValue(FULL)
    await replaceImageAt(editor, 0, "assets/x.png")
    expect(card()?.titleKey).toBe("editorToolbar.imageAddFailed")
    expect(bell()).toEqual([])
  })

  it("is said when a pasted picture cannot be stored", async () => {
    storage.importAssetBytes.mockRejectedValue(FULL)
    pasteFiles(new File(["x"], "a.png", { type: "image/png" }))
    await settle()
    expect(card()).toMatchObject({
      titleKey: "editorToolbar.imageAddFailed",
      lineKey: "notices.app.notAddedLine",
    })
    expect(text()).toBe("text")
  })

  it("does not say that the note is unchanged when other pictures were pasted", async () => {
    storage.importAssetBytes
      .mockRejectedValueOnce(FULL)
      .mockResolvedValue({ kind: "image", relPath: "assets/b.png", fileName: "b.png" })
    pasteFiles(
      new File(["x"], "a.png", { type: "image/png" }),
      new File(["y"], "b.png", { type: "image/png" }),
    )
    await settle()
    expect(editor.getHTML()).toContain("assets/b.png")
    expect(card()?.lineKey).toBe("notices.app.othersAddedLine")
  })

  it.each([
    [["/x/a.png"], "editorToolbar.imageAddFailed"],
    [["/x/a.zip"], "editorToolbar.fileFailed"],
  ])("is said when %s is dropped from another program", async (paths, titleKey) => {
    storage.importAsset.mockRejectedValue(FULL)
    await bindTauriFileDrop(editor.view, () => 1)
    await webview.drop!({ payload: { type: "drop", paths } })
    expect(card()).toMatchObject({ titleKey, lineKey: "notices.app.notAddedLine" })
    expect(text()).toBe("text")
  })
})
