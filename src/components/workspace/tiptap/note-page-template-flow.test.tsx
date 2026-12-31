// @vitest-environment happy-dom
// The whole way in the editor: the "Add" menu, the dialog, the text that is saved, and the note
// opened again from that text.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import i18n from "@/lib/i18n"
import { listNoteTemplates, readNoteTemplate } from "@/lib/storage"
import { useNoteModulesStore } from "../note-modules/note-modules-store"
import { TiptapEditor } from "./TiptapEditor"
import { flushEditorSerializations } from "./editor-serialization-lifecycle"

vi.mock("@/lib/storage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/storage")>()),
  listNoteTemplates: vi.fn(),
  readNoteTemplate: vi.fn(),
}))

const NOTE = "# Plan\n\n*  odd   bullet\n\n[[Parent]]\n\n# Log\n\n%% kept %%"
const props = {
  notePages: { mode: "flagged", flag: true } as const,
  noteId: "template-flow",
  vaultPath: "/template-flow",
}
const openMenu = () =>
  fireEvent.keyDown(screen.getByRole("button", { name: "Add" }), { key: "Enter" })

beforeEach(async () => {
  localStorage.clear()
  await i18n.changeLanguage("en")
  useNoteModulesStore.setState({ templatesEnabled: true })
  vi.mocked(listNoteTemplates).mockResolvedValue([{ name: "Day", path: "Templates/Day.md" }])
  vi.mocked(readNoteTemplate).mockResolvedValue("# Log\n\n- [ ] check\n")
})
afterEach(cleanup)

it("adds the page after the others, saves the rest unchanged and opens it again", async () => {
  const onChange = vi.fn()
  const { unmount } = render(<TiptapEditor {...props} value={NOTE} onChange={onChange} />)
  await screen.findByRole("tab", { name: "Log" })
  openMenu()
  fireEvent.click(await screen.findByRole("menuitem", { name: "Page from template" }))
  await screen.findByRole("radio", { name: "Day" })
  fireEvent.change(screen.getByLabelText("Page name"), { target: { value: "Log" } })
  fireEvent.click(screen.getByRole("button", { name: "Create page" }))
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["Plan", "Log", "Log"])
  act(() => flushEditorSerializations())
  const saved = String(onChange.mock.lastCall?.[0])
  expect(saved.trimEnd()).toBe(`${NOTE}\n\n# Log\n\n- [ ] check`)
  unmount()

  render(<TiptapEditor {...props} value={saved} onChange={vi.fn()} />)
  // The new page is the open one, although an earlier page has the same name.
  await waitFor(() =>
    expect(screen.getAllByRole("tab").map((tab) => tab.getAttribute("aria-selected"))).toEqual([
      "false",
      "false",
      "true",
    ]),
  )
})

it("offers no templates when their module is off, and cancelling saves nothing", async () => {
  const onChange = vi.fn()
  render(<TiptapEditor {...props} value={NOTE} onChange={onChange} />)
  await screen.findByRole("tab", { name: "Log" })
  openMenu()
  fireEvent.click(await screen.findByRole("menuitem", { name: "Page from template" }))
  fireEvent.click(await screen.findByRole("button", { name: "Cancel" }))
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  act(() => flushEditorSerializations())
  expect(onChange).not.toHaveBeenCalled()

  act(() => useNoteModulesStore.setState({ templatesEnabled: false }))
  openMenu()
  await screen.findByRole("menuitem", { name: "Add page" })
  expect(screen.queryByRole("menuitem", { name: "Page from template" })).toBeNull()
})

it("closes an open dialog when Templates is disabled and does not reopen it later", async () => {
  const onChange = vi.fn()
  render(<TiptapEditor {...props} value={NOTE} onChange={onChange} />)
  await screen.findByRole("tab", { name: "Log" })
  openMenu()
  fireEvent.click(await screen.findByRole("menuitem", { name: "Page from template" }))
  await screen.findByRole("radio", { name: "Day" })

  act(() => useNoteModulesStore.setState({ templatesEnabled: false }))
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())

  act(() => useNoteModulesStore.setState({ templatesEnabled: true }))
  expect(screen.queryByRole("dialog")).toBeNull()
  act(() => flushEditorSerializations())
  expect(onChange).not.toHaveBeenCalled()
})

it("closes on Escape without saving and returns focus to the Add button", async () => {
  const onChange = vi.fn()
  render(<TiptapEditor {...props} value={NOTE} onChange={onChange} />)
  await screen.findByRole("tab", { name: "Log" })
  const add = screen.getByRole("button", { name: "Add" })
  add.focus()
  openMenu()
  fireEvent.click(await screen.findByRole("menuitem", { name: "Page from template" }))
  const radio = await screen.findByRole("radio", { name: "Day" })
  fireEvent.keyDown(radio, { key: "Escape" })
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  await waitFor(() => expect(document.activeElement).toBe(add))
  act(() => flushEditorSerializations())
  expect(onChange).not.toHaveBeenCalled()
})
