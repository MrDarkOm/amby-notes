// @vitest-environment happy-dom
import { act, cleanup, render } from "@testing-library/react"
import { Editor } from "@tiptap/core"
import StarterKit from "@tiptap/starter-kit"
import { afterEach, expect, it, vi } from "vitest"
import "@/lib/i18n"
import { BlockInsertPanel } from "./BlockInsertPanel"
import { getSlashItems } from "./block-insert-items"
import { SLASH_MENU_KEY_EVENT, type SlashMenuKey } from "./slash-menu"

afterEach(cleanup)

function press(key: string) {
  const detail: SlashMenuKey = {
    key,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
  }
  window.dispatchEvent(new CustomEvent(SLASH_MENU_KEY_EVENT, { detail }))
}

// Keys typed faster than the list is redrawn: Enter takes the row the arrows reached, not the row
// that was drawn last.
it("inserts the row reached by the arrows even before the list is redrawn", () => {
  const editor = new Editor({ extensions: [StarterKit], content: "<p>/</p>" })
  const items = getSlashItems()
  const [first, second] = [items[0], items[1]].map((item) =>
    vi.spyOn(item, "inline").mockImplementation(() => undefined),
  )
  render(
    <BlockInsertPanel
      editor={editor}
      source="slash"
      slashQuery=""
      range={{ from: 1, to: 2 }}
      anchorRect={{ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }}
      onClose={() => {}}
    />,
  )
  act(() => {
    press("ArrowDown")
    press("Enter")
  })
  expect(first).not.toHaveBeenCalled()
  expect(second).toHaveBeenCalledTimes(1)
  editor.destroy()
})
