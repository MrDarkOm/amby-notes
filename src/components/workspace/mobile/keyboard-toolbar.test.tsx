// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { Editor } from "@tiptap/core"
import StarterKit from "@tiptap/starter-kit"
import TaskItem from "@tiptap/extension-task-item"
import TaskList from "@tiptap/extension-task-list"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import "@/lib/i18n"
import { setAssetContext } from "../tiptap/asset-resolver"
import { IndentShortcut } from "../tiptap/indent-shortcut"
import { KeyboardToolbar } from "./keyboard-toolbar"
import { useMobileChromeStore } from "./mobile-chrome-store"
import { useMobileKeyboardStore } from "./keyboard-store"

const photo = vi.hoisted(() => ({ insert: vi.fn(), available: true }))
vi.mock("../tiptap/block-insert-items", async (orig) => {
  const actual = await orig<typeof import("../tiptap/block-insert-items")>()
  return {
    ...actual,
    INLINE_INSERT_ITEMS: actual.INLINE_INSERT_ITEMS.map((item) =>
      item.id === "image-local" ? { ...item, inline: photo.insert } : item,
    ),
  }
})
vi.mock("../tiptap/image-commands", async (orig) => {
  const actual = await orig<typeof import("../tiptap/image-commands")>()
  return { ...actual, canEditImageFiles: () => photo.available }
})

const ORDER = [
  "undo",
  "bold",
  "bullet-list",
  "task-list",
  "link",
  "photo",
  "heading",
  "slash",
  "indent",
  "redo",
]

function makeEditor(content = "<p>Hello</p>") {
  const element = document.createElement("div")
  document.body.append(element)
  const editor = new Editor({
    element,
    extensions: [StarterKit, TaskList, TaskItem, IndentShortcut],
    content,
  })
  setAssetContext(editor, { vaultPath: "/v", notePath: "/v/n.md", noteId: "n" })
  return editor
}

function button(name: string): HTMLButtonElement {
  return document.querySelector<HTMLButtonElement>(`[data-keyboard-action="${name}"]`)!
}

beforeEach(() => {
  photo.insert.mockReset()
  photo.available = true
  useMobileChromeStore.getState().reset()
  useMobileKeyboardStore.getState().reset()
})
afterEach(cleanup)

describe("KeyboardToolbar", () => {
  it("lays the buttons out in the approved order with Hide pinned right", () => {
    const editor = makeEditor()
    render(<KeyboardToolbar editor={editor} />)
    const scroll = document.querySelector("[data-keyboard-scroll]")!
    const actions = [...scroll.querySelectorAll("[data-keyboard-action]")].map((b) =>
      b.getAttribute("data-keyboard-action"),
    )
    expect(actions).toEqual(ORDER)
    const pin = document.querySelector("[data-keyboard-pin]")!
    expect(pin.querySelector('[data-keyboard-action="hide"]')).not.toBeNull()
    expect(screen.getByRole("toolbar")).toBeTruthy()
  })

  it("keeps the editor focus when a button is pressed", () => {
    const editor = makeEditor()
    render(<KeyboardToolbar editor={editor} />)
    const down = new Event("mousedown", { bubbles: true, cancelable: true })
    button("bold").dispatchEvent(down)
    expect(down.defaultPrevented).toBe(true)
  })

  it("changes the document: bold, lists, heading, indent", () => {
    const editor = makeEditor("<p>Hello</p>")
    render(<KeyboardToolbar editor={editor} />)
    editor.commands.setTextSelection({ from: 1, to: 6 })
    act(() => fireEvent.click(button("bold")))
    expect(editor.getHTML()).toContain("<strong>Hello</strong>")
    expect(button("bold").getAttribute("aria-pressed")).toBe("true")
    act(() => fireEvent.click(button("heading")))
    expect(editor.isActive("heading", { level: 2 })).toBe(true)
    expect(button("heading").getAttribute("aria-pressed")).toBe("true")
    act(() => fireEvent.click(button("heading")))
    act(() => fireEvent.click(button("bullet-list")))
    expect(editor.isActive("bulletList")).toBe(true)
    expect(button("bullet-list").getAttribute("aria-pressed")).toBe("true")
    act(() => fireEvent.click(button("bullet-list")))
    act(() => fireEvent.click(button("task-list")))
    expect(editor.isActive("taskList")).toBe(true)
  })

  it("indents text with the Tab behaviour", () => {
    const editor = makeEditor("<p>Hello</p>")
    render(<KeyboardToolbar editor={editor} />)
    editor.commands.setTextSelection(1)
    act(() => fireEvent.click(button("indent")))
    expect(editor.getText()).toBe("\tHello")
  })

  it("opens the existing suggestion triggers: [[ for Link and / for the block menu", () => {
    const editor = makeEditor("<p></p>")
    render(<KeyboardToolbar editor={editor} />)
    act(() => fireEvent.click(button("link")))
    expect(editor.getText()).toBe("[[")
    act(() => fireEvent.click(button("slash")))
    expect(editor.getText()).toBe("[[/")
  })

  it("uses the published history for Undo and Redo", () => {
    const editor = makeEditor()
    const undo = vi.fn()
    const redo = vi.fn()
    useMobileChromeStore.getState().publish({ canUndo: true, canRedo: false, undo, redo })
    render(<KeyboardToolbar editor={editor} />)
    expect(button("redo").disabled).toBe(true)
    act(() => fireEvent.click(button("undo")))
    expect(undo).toHaveBeenCalledTimes(1)
  })

  it("imports a photo through the shared image command, disabled when unavailable", () => {
    const editor = makeEditor()
    const { unmount } = render(<KeyboardToolbar editor={editor} />)
    act(() => fireEvent.click(button("photo")))
    expect(photo.insert).toHaveBeenCalledWith(editor, { vaultPath: "/v", notePath: "/v/n.md" })
    unmount()
    photo.available = false
    render(<KeyboardToolbar editor={editor} />)
    expect(button("photo").disabled).toBe(true)
  })

  it("Hide blurs the editor", async () => {
    const editor = makeEditor()
    editor.view.dom.focus()
    expect(document.activeElement).toBe(editor.view.dom)
    render(<KeyboardToolbar editor={editor} />)
    act(() => fireEvent.click(button("hide")))
    await act(async () => new Promise((resolve) => setTimeout(resolve, 50)))
    expect(document.activeElement).not.toBe(editor.view.dom)
  })
})
