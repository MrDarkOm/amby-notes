// @vitest-environment happy-dom
import { act, cleanup, renderHook } from "@testing-library/react"
import { Editor } from "@tiptap/core"
import StarterKit from "@tiptap/starter-kit"
import { afterEach, beforeEach, expect, it } from "vitest"
import { useMobileKeyboardStore } from "../mobile/keyboard-store"
import { useKeyboardEditorBinding } from "./use-touch-editing"

beforeEach(() => useMobileKeyboardStore.getState().reset())
afterEach(cleanup)

function mount() {
  const element = document.createElement("div")
  document.body.append(element)
  return new Editor({ element, extensions: [StarterKit], content: "<p>x</p>" })
}

it("registers the editor with the keyboard store only while it is focused", () => {
  const editor = mount()
  renderHook(() => useKeyboardEditorBinding(editor, true))
  expect(useMobileKeyboardStore.getState().editor).toBeNull()
  act(() => editor.view.dom.focus())
  expect(useMobileKeyboardStore.getState().editor).toBe(editor)
  act(() => editor.view.dom.blur())
  expect(useMobileKeyboardStore.getState().editor).toBeNull()
})

it("does nothing when disabled (desktop, read mode)", () => {
  const editor = mount()
  renderHook(() => useKeyboardEditorBinding(editor, false))
  act(() => editor.view.dom.focus())
  expect(useMobileKeyboardStore.getState().editor).toBeNull()
})
