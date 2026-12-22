// @vitest-environment happy-dom
// A picture inside pasted text (Word for the web puts it on the clipboard as a `data:`
// address) is stored as an attachment; base64 never reaches the Markdown.
import { Editor } from "@tiptap/core"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { ImportedAsset } from "@/lib/storage"
import { useAppNoticesStore } from "../notices/use-app-notices-store"
import { setAssetContext } from "./asset-resolver"
import { PNG_BASE64, PNG_URL, wordPicture, wordText } from "./fixtures/word-pictures"
import { ImageLine } from "./image-line"
import { ImagePlacement } from "./image-placement"
import { docToMarkdown } from "./markdown"
import { MarkdownPaste } from "./markdown-paste"
import { MediaDrop } from "./media-drop"
import { schemaExtensions } from "./schema"

const storage = vi.hoisted(() => ({
  native: true,
  importAssetBytes:
    vi.fn<
      (vault: string, note: string, bytes: Uint8Array, ext: string) => Promise<ImportedAsset | null>
    >(),
}))
vi.mock("@/lib/storage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/storage")>()),
  isTauri: () => storage.native,
  importAssetBytes: storage.importAssetBytes,
}))

const NOTE = { vaultPath: "/vault", notePath: "/vault/note.md" }
const editors: Editor[] = []
let stored = 0

function asset(ext: string): ImportedAsset {
  stored += 1
  const name = `picture-${stored}.${ext}`
  return { relPath: `assets/${name}`, fileName: name, kind: "image", absPath: "" }
}

beforeEach(() => {
  stored = 0
  storage.native = true
  storage.importAssetBytes.mockReset()
  storage.importAssetBytes.mockImplementation(async (_v, _n, _b, ext) => asset(ext))
  useAppNoticesStore.setState(useAppNoticesStore.getInitialState())
})

afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy()
  document.body.replaceChildren()
})

function makeEditor(content = "<p></p>"): Editor {
  const element = document.body.appendChild(document.createElement("div"))
  const editor = new Editor({
    element,
    extensions: [...schemaExtensions, ImageLine, ImagePlacement, MediaDrop, MarkdownPaste],
    content,
  })
  setAssetContext(editor, NOTE)
  editors.push(editor)
  return editor
}

function paste(editor: Editor, html: string, text = "pasted") {
  const data = new DataTransfer()
  data.setData("text/html", html)
  data.setData("text/plain", text)
  const event = new ClipboardEvent("paste", { bubbles: true, cancelable: true })
  Object.defineProperty(event, "clipboardData", { value: data })
  editor.view.dom.dispatchEvent(event)
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20))
const markdown = (editor: Editor) => docToMarkdown(editor.state.doc)
const notices = () => useAppNoticesStore.getState().notices.map((notice) => notice.id)
function images(editor: Editor): string[] {
  const found: string[] = []
  editor.state.doc.descendants((node) => {
    if (node.type.name === "image") found.push(node.attrs.src as string)
  })
  return found
}

const WORD = wordText("Before") + wordPicture(PNG_URL) + wordText("After")

describe("a picture inside pasted text", () => {
  it("is stored as an attachment and stays in its place", async () => {
    const editor = makeEditor()
    paste(editor, WORD)
    await settle()

    expect(storage.importAssetBytes).toHaveBeenCalledTimes(1)
    const [vault, note, bytes, ext] = storage.importAssetBytes.mock.calls[0]
    expect([vault, note, ext]).toEqual([NOTE.vaultPath, NOTE.notePath, "png"])
    expect(Buffer.from(bytes).toString("base64")).toBe(PNG_BASE64)
    expect(images(editor)).toEqual(["assets/picture-1.png"])
    const out = markdown(editor)
    expect(out).not.toContain("data:")
    expect(out.indexOf("Before")).toBeLessThan(out.indexOf("assets/picture-1.png"))
    expect(out.indexOf("assets/picture-1.png")).toBeLessThan(out.indexOf("After"))
    expect(notices()).toEqual([])
  })

  it("keeps several pictures in order, beside one with a web address", async () => {
    const editor = makeEditor()
    paste(
      editor,
      wordPicture(PNG_URL) +
        wordText("middle") +
        wordPicture("https://example.com/a.png") +
        wordPicture(PNG_URL),
    )
    await settle()

    expect(images(editor)).toEqual([
      "assets/picture-1.png",
      "https://example.com/a.png",
      "assets/picture-2.png",
    ])
  })

  it("is stored when it is all that was copied", async () => {
    const editor = makeEditor()
    paste(editor, wordPicture(PNG_URL), "")
    await settle()

    expect(images(editor)).toEqual(["assets/picture-1.png"])
  })

  it.each([
    ["an unsupported kind", "data:image/x-emf;base64,AQAAAA=="],
    ["broken base64", "data:image/png;base64,@@@not-base64"],
    ["bytes that are no picture", "data:image/png;base64,aGVsbG8gd29ybGQ="],
    ["an empty address", "data:image/png;base64,"],
    ["no picture type", "data:text/html;base64,PGI+eDwvYj4="],
    ["a file of Word's own folder", "file:///C:/Users/x/AppData/Local/Temp/clip_image001.png"],
    ["a blob address", "blob:https://example.com/0f7a"],
  ])("with %s: the text is pasted and the person is told", async (_name, src) => {
    const editor = makeEditor()
    paste(editor, wordText("Before") + wordPicture(src) + wordText("After"))
    await settle()

    expect(storage.importAssetBytes).not.toHaveBeenCalled()
    expect(images(editor)).toEqual([])
    expect(markdown(editor)).toMatch(/Before[\s\S]*After/u)
    expect(markdown(editor)).not.toMatch(/data:|file:|blob:/u)
    expect(notices()).toEqual(["pasted-pictures"])
  })

  it("over the attachment limit is not sent to be stored", async () => {
    const editor = makeEditor()
    const huge = `data:image/png;base64,iVBORw0KGgo${"A".repeat(35 * 1024 * 1024)}`
    paste(editor, wordText("Before") + wordPicture(huge) + wordText("After"))
    await settle()

    expect(storage.importAssetBytes).not.toHaveBeenCalled()
    expect(markdown(editor)).toMatch(/Before[\s\S]*After/u)
    expect(notices()).toEqual(["pasted-pictures"])
  })

  it("that the vault refuses does not take the other pictures with it", async () => {
    storage.importAssetBytes.mockRejectedValueOnce(new Error("disk full"))
    const editor = makeEditor()
    paste(editor, wordPicture(PNG_URL) + wordText("middle") + wordPicture(PNG_URL))
    await settle()

    expect(images(editor)).toEqual(["assets/picture-1.png"])
    expect(markdown(editor)).toContain("middle")
    expect(notices()).toEqual(["pasted-pictures"])
  })

  it("cannot be stored in the browser build: the text is pasted and it is said", async () => {
    storage.native = false
    const editor = makeEditor()
    paste(editor, WORD)
    await settle()

    expect(images(editor)).toEqual([])
    expect(markdown(editor)).toMatch(/Before[\s\S]*After/u)
    expect(notices()).toEqual(["pasted-pictures"])
  })

  it("is undone together with the text in one step", async () => {
    const editor = makeEditor("<p>Start</p>")
    editor.commands.focus("end")
    paste(editor, WORD)
    await settle()
    expect(images(editor)).toHaveLength(1)

    editor.commands.undo()

    expect(markdown(editor).trim()).toBe("Start")
  })

  it("goes where it was pasted when the person typed meanwhile", async () => {
    let release: () => void = () => {}
    storage.importAssetBytes.mockImplementationOnce(
      (_v, _n, _b, ext) => new Promise((resolve) => (release = () => resolve(asset(ext)))),
    )
    const editor = makeEditor("<p>first</p><p>last</p>")
    editor.commands.setTextSelection(6)
    paste(editor, wordPicture(PNG_URL), "")
    editor.commands.insertContentAt(editor.state.doc.content.size - 1, " typed")
    release()
    await settle()

    const out = markdown(editor)
    expect(out.indexOf("picture-1")).toBeGreaterThan(out.indexOf("first"))
    expect(out.indexOf("picture-1")).toBeLessThan(out.indexOf("last typed"))
  })

  it.each([
    ["closed", (editor: Editor) => editor.destroy()],
    [
      "switched",
      (editor: Editor) => setAssetContext(editor, { ...NOTE, notePath: "/vault/other.md" }),
    ],
    ["locked", (editor: Editor) => editor.setEditable(false)],
  ])("is not put into a note that was %s before it was stored", async (_name, change) => {
    let release: () => void = () => {}
    storage.importAssetBytes.mockImplementationOnce(
      (_v, _n, _b, ext) => new Promise((resolve) => (release = () => resolve(asset(ext)))),
    )
    const editor = makeEditor("<p>Start</p>")
    paste(editor, WORD)
    await settle()
    const state = editor.state
    change(editor)
    release()
    await settle()

    expect(editor.state.doc.eq(state.doc)).toBe(true)
    expect(notices()).toEqual(["paste-dropped"])
  })

  it("is not stored for a read-only note", async () => {
    const editor = makeEditor("<p>Start</p>")
    editor.setEditable(false)
    paste(editor, WORD)
    await settle()

    expect(storage.importAssetBytes).not.toHaveBeenCalled()
    expect(markdown(editor).trim()).toBe("Start")
  })

  it("leaves a paste as plain text (Shift) to the plain text", async () => {
    const editor = makeEditor("<p>Start</p>")
    editor.view.dom.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Shift", keyCode: 16, shiftKey: true, bubbles: true }),
    )
    paste(editor, WORD, "plain")
    await settle()

    expect(storage.importAssetBytes).not.toHaveBeenCalled()
    expect(markdown(editor)).toContain("plain")
  })

  it("leaves a paste into a code block as plain text", async () => {
    const editor = makeEditor("<pre><code>x</code></pre>")
    editor.commands.focus("end")
    paste(editor, WORD, "plain")
    await settle()

    expect(storage.importAssetBytes).not.toHaveBeenCalled()
  })
})
