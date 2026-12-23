// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import type { Editor } from "@tiptap/react"
import { useState } from "react"
import { afterEach, expect, it, vi } from "vitest"
import "@/lib/i18n"
import { WikiLinkContextMenu } from "./WikiLinkContextMenu"

afterEach(cleanup)

it("opens the wiki-link edit form from the keyboard and returns focus on dismissal", async () => {
  const editor = { isEditable: true } as Editor
  const link = {
    clientX: 20,
    clientY: 20,
    from: 0,
    to: 8,
    raw: "Note",
    target: "Note",
    label: "Note",
    hasAlias: false,
  }
  function Harness() {
    const [open, setOpen] = useState(false)
    return (
      <>
        <button onClick={() => setOpen(true)}>Link</button>
        <WikiLinkContextMenu
          editor={editor}
          context={open ? link : null}
          onNavigate={vi.fn()}
          onClose={() => setOpen(false)}
        />
      </>
    )
  }
  render(<Harness />)
  const opener = screen.getByRole("button")
  opener.focus()
  fireEvent.click(opener)
  const [open, change] = screen.getAllByRole("menuitem")
  expect(document.activeElement).toBe(open)
  fireEvent.keyDown(open, { key: "ArrowDown" })
  expect(document.activeElement).toBe(change)
  fireEvent.keyDown(change, { key: "Enter" })
  expect(screen.queryByRole("menu")).toBeNull()
  const editorInput = screen.getByRole("textbox")
  expect((editorInput as HTMLInputElement).value).toBe("Note")
  expect(document.activeElement).toBe(editorInput)
  fireEvent.keyDown(editorInput, { key: "Escape" })
  await act(async () => {})
  expect(screen.queryByRole("textbox")).toBeNull()
  expect(document.activeElement).toBe(opener)
})
