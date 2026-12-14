// @vitest-environment happy-dom
// The block menu shows one submenu at a time: opening another closes the one that was open.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { Editor } from "@tiptap/core"
import StarterKit from "@tiptap/starter-kit"
import Image from "@tiptap/extension-image"
import i18n from "@/lib/i18n"
import { BlockActionsPanel } from "./BlockActionsPanel"

let editor: Editor

beforeEach(async () => {
  await i18n.changeLanguage("ru")
  editor = new Editor({
    extensions: [StarterKit, Image.configure({ inline: true })],
    content: '<p><img src="https://example.com/a.png" alt="a"></p>',
  })
})
afterEach(() => {
  cleanup()
  editor.destroy()
})

function openPanel() {
  const noop = vi.fn()
  render(
    <BlockActionsPanel
      editor={editor}
      nodePos={0}
      nodeType="paragraph"
      isCallout={false}
      anchorRect={{ left: 0, top: 0, right: 10, bottom: 10, width: 10, height: 10 } as never}
      onDuplicate={noop}
      onDelete={noop}
      onInsertAbove={noop}
      onInsertBelow={noop}
      onFocusInsideBlock={noop}
      onClose={noop}
    />,
  )
}

const press = (label: string) =>
  act(() => {
    fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${label}`) }))
  })
const submenus = () => document.body.querySelectorAll(".amby-turn-into-menu")

describe("block menu submenus", () => {
  it("keeps only the last opened submenu open", () => {
    openPanel()
    press("Выравнивание")
    expect(submenus()).toHaveLength(1)

    press("Преобразовать в")
    expect(submenus()).toHaveLength(1)
    expect(screen.queryByRole("button", { name: /По центру/ })).toBeNull()

    press("Подпись и alt-текст")
    expect(submenus()).toHaveLength(1)
    expect(screen.queryByRole("button", { name: /^Абзац/ })).toBeNull()

    press("Подпись и alt-текст")
    expect(submenus()).toHaveLength(0)
  })
})
