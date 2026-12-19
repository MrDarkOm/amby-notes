// @vitest-environment happy-dom
import { act, cleanup, render } from "@testing-library/react"
import { Editor } from "@tiptap/core"
import StarterKit from "@tiptap/starter-kit"
import { afterEach, beforeEach, expect, it } from "vitest"
import "@/lib/i18n"
import { BottomIslandsOrKeyboard } from "./bottom-chrome"
import { useMobileKeyboardStore } from "./keyboard-store"

beforeEach(() => useMobileKeyboardStore.getState().reset())
afterEach(cleanup)

const noop = () => {}

it("swaps the bottom islands for the keyboard toolbar while the keyboard is open", () => {
  const editor = new Editor({ extensions: [StarterKit], content: "<p>x</p>" })
  const { container } = render(
    <BottomIslandsOrKeyboard
      isNoteScreen
      tabCount={1}
      hidden={false}
      onOpenSearch={noop}
      onOpenCreate={noop}
      onOpenMenu={noop}
      onOpenTabs={noop}
    />,
  )
  expect(container.querySelector("[data-mobile-bottom-islands]")).not.toBeNull()
  expect(container.querySelector("[data-keyboard-toolbar]")).toBeNull()

  act(() => {
    useMobileKeyboardStore.getState().setEditor(editor)
    useMobileKeyboardStore.getState().setShrunk(true)
  })
  expect(container.querySelector("[data-mobile-bottom-islands]")).toBeNull()
  expect(container.querySelector("[data-keyboard-toolbar]")).not.toBeNull()

  act(() => useMobileKeyboardStore.getState().setShrunk(false))
  expect(container.querySelector("[data-mobile-bottom-islands]")).not.toBeNull()
})
