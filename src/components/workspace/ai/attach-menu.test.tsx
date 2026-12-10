// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import "@/lib/i18n"
import { AttachMenu } from "./attach-menu"

afterEach(cleanup)

it("enters the attachment tree by keyboard and gives focus back to the trigger on Escape", async () => {
  render(
    <AttachMenu
      chat={null}
      treeItems={[]}
      openDocs={{}}
      vault={null}
      currentDoc={null}
      disabled={false}
      triggerClassName=""
      getPanel={() => null}
      onChangeChat={vi.fn()}
      onAddCurrent={vi.fn()}
      onPickFile={vi.fn()}
    />,
  )
  const trigger = screen.getByRole("button")
  trigger.focus()
  await act(async () => fireEvent.click(trigger))
  const [file, note] = screen.getAllByRole("menuitem")
  expect(document.activeElement).toBe(file)
  fireEvent.keyDown(file, { key: "ArrowDown" })
  expect(document.activeElement).toBe(note)
  fireEvent.keyDown(note, { key: "Enter" })
  expect(screen.queryByRole("menu")).toBeNull()
  const search = screen.getByRole("textbox")
  await waitFor(() => expect(document.activeElement).toBe(search))
  fireEvent.keyDown(search, { key: "Escape" })
  await waitFor(() => expect(document.activeElement).toBe(trigger))
})
