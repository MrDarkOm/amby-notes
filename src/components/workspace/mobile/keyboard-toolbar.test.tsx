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
import { backspace, moveCaret, selectBlock } from "./keyboard-commands"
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

const ORDER = ["attach", "commands", "link", "undo", "redo", "format", "gamepad"]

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
  const key = (name: string) =>
    document.querySelector<HTMLButtonElement>(`[data-keyboard-key="${name}"]`)!
  const panel = () => document.querySelector("[data-keyboard-panel]")

  it("lays the buttons out in the approved order with Hide beside them", () => {
    const editor = makeEditor()
    render(<KeyboardToolbar editor={editor} />)
    const scroll = document.querySelector("[data-keyboard-scroll]")!
    const actions = [...scroll.querySelectorAll("[data-keyboard-action]")].map((b) =>
      b.getAttribute("data-keyboard-action"),
    )
    expect(actions).toEqual(ORDER)
    expect(scroll.querySelector('[data-keyboard-action="hide"]')).toBeNull()
    expect(button("hide")).not.toBeNull()
    expect(screen.getByRole("toolbar")).toBeTruthy()
    expect(panel()).toBeNull()
  })

  it("keeps the editor focus when a button is pressed", () => {
    const editor = makeEditor()
    render(<KeyboardToolbar editor={editor} />)
    const down = new Event("mousedown", { bubbles: true, cancelable: true })
    button("link").dispatchEvent(down)
    expect(down.defaultPrevented).toBe(true)
  })

  it("puts a panel where the keyboard was and gives the keyboard back", () => {
    const editor = makeEditor()
    const { unmount } = render(<KeyboardToolbar editor={editor} />)
    act(() => fireEvent.click(button("format")))
    expect(panel()?.getAttribute("data-keyboard-panel")).toBe("format")
    expect(editor.view.dom.getAttribute("inputmode")).toBe("none")
    expect(useMobileKeyboardStore.getState().editor).toBe(editor)
    act(() => fireEvent.click(button("gamepad")))
    expect(panel()?.getAttribute("data-keyboard-panel")).toBe("gamepad")
    act(() => fireEvent.click(button("gamepad")))
    expect(panel()).toBeNull()
    expect(editor.view.dom.hasAttribute("inputmode")).toBe(false)
    act(() => fireEvent.click(button("format")))
    unmount()
    expect(editor.view.dom.hasAttribute("inputmode")).toBe(false)
  })

  it("formats from the Aa panel: bold, lists, headings, indent", () => {
    const editor = makeEditor("<p>Hello</p>")
    render(<KeyboardToolbar editor={editor} />)
    act(() => fireEvent.click(button("format")))
    editor.commands.setTextSelection({ from: 1, to: 6 })
    act(() => fireEvent.click(key("bold")))
    expect(editor.getHTML()).toContain("<strong>Hello</strong>")
    expect(key("bold").getAttribute("aria-pressed")).toBe("true")
    act(() => fireEvent.click(key("h2")))
    expect(editor.isActive("heading", { level: 2 })).toBe(true)
    act(() => fireEvent.click(key("paragraph")))
    expect(editor.isActive("paragraph")).toBe(true)
    editor.commands.setTextSelection(1)
    act(() => fireEvent.click(key("indent")))
    expect(editor.state.doc.firstChild?.textContent).toBe("\tHello")
    act(() => fireEvent.click(key("outdent")))
    expect(editor.state.doc.firstChild?.textContent).toBe("Hello")
    act(() => fireEvent.click(key("bullet-list")))
    expect(editor.isActive("bulletList")).toBe(true)
  })

  it("moves the caret, selects and deletes from the pad", () => {
    const editor = makeEditor("<p>Hello</p><p>World</p>")
    render(<KeyboardToolbar editor={editor} />)
    act(() => fireEvent.click(button("gamepad")))
    editor.commands.setTextSelection(3)
    act(() => fireEvent.click(key("right")))
    expect(editor.state.selection.from).toBe(4)
    act(() => moveCaret(editor, "doc-end"))
    expect(editor.state.selection.from).toBe(13)
    act(() => backspace(editor))
    expect(editor.getText()).toBe("Hello\n\nWorl")
    act(() => selectBlock(editor))
    act(() => fireEvent.click(key("backspace")))
    expect(editor.getText()).toBe("Hello\n\n")
    expect(key("sketch").disabled).toBe(true)
  })

  it("opens the existing suggestion triggers: [[ for Link and / for commands", () => {
    const editor = makeEditor("<p></p>")
    render(<KeyboardToolbar editor={editor} />)
    act(() => fireEvent.click(button("link")))
    expect(editor.getText()).toBe("[[")
    act(() => fireEvent.click(button("commands")))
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
    act(() => fireEvent.click(button("attach")))
    expect(photo.insert).toHaveBeenCalledWith(editor, { vaultPath: "/v", notePath: "/v/n.md" })
    unmount()
    photo.available = false
    render(<KeyboardToolbar editor={editor} />)
    expect(button("attach").disabled).toBe(true)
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
