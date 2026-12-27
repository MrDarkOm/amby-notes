// @vitest-environment happy-dom
// A page from a template: the choice, cancelling at any moment, and refusals that say so.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import i18n from "@/lib/i18n"
import { listNoteTemplates, readNoteTemplate } from "@/lib/storage"
import { TemplatePageDialog } from "./template-page-dialog"

vi.mock("@/lib/storage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/storage")>()),
  listNoteTemplates: vi.fn(),
  readNoteTemplate: vi.fn(),
}))

const list = vi.mocked(listNoteTemplates)
const read = vi.mocked(readNoteTemplate)
const onCreate = vi.fn(() => true)
const onClose = vi.fn()
const show = () =>
  render(<TemplatePageDialog initialName="Page 3" onCreate={onCreate} onClose={onClose} />)
const create = () => screen.getByRole<HTMLButtonElement>("button", { name: "Create page" })

beforeEach(async () => {
  vi.clearAllMocks()
  onCreate.mockReturnValue(true)
  await i18n.changeLanguage("en")
  list.mockResolvedValue([
    { name: "Day", path: "Templates/Day.md" },
    { name: "Meeting", path: "Templates/Meeting.md" },
  ])
  read.mockResolvedValue("text")
})
afterEach(cleanup)

it("fills the page from the chosen template under the given name", async () => {
  show()
  fireEvent.click(await screen.findByRole("radio", { name: "Meeting" }))
  fireEvent.change(screen.getByLabelText("Page name"), { target: { value: " Standup " } })
  fireEvent.click(create())
  await waitFor(() => expect(onCreate).toHaveBeenCalledWith("Standup", "text"))
  expect(read).toHaveBeenCalledWith("Meeting", "Standup")
  expect(screen.queryByRole("alert")).toBeNull()
})

it("cancels without reading, and adds nothing when closed while the template is read", async () => {
  const { unmount } = show()
  await screen.findByRole("radio", { name: "Day" })
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
  expect(onClose).toHaveBeenCalledOnce()
  expect(read).not.toHaveBeenCalled()

  let finish = (_text: string) => {}
  read.mockReturnValue(new Promise((resolve) => (finish = resolve)))
  fireEvent.click(create())
  fireEvent.click(create())
  expect(read).toHaveBeenCalledOnce()
  expect(screen.getByLabelText<HTMLInputElement>("Page name").disabled).toBe(true)
  const radio = screen.getByRole<HTMLButtonElement>("radio", { name: "Meeting" })
  expect(radio.disabled).toBe(true)
  fireEvent.keyDown(document, { key: "Escape" })
  expect(onClose).toHaveBeenCalledTimes(2)
  unmount()
  finish("late")
  await Promise.resolve()
  await Promise.resolve()
  expect(onCreate).not.toHaveBeenCalled()
})

it("stays open and says that nothing changed when the page cannot be added", async () => {
  onCreate.mockReturnValue(false)
  show()
  await screen.findByRole("radio", { name: "Day" })
  fireEvent.click(create())
  expect((await screen.findByRole("alert")).textContent).toContain("Could not add the page")
  read.mockRejectedValue(new Error("gone"))
  fireEvent.click(create())
  await waitFor(() => expect(read).toHaveBeenCalledTimes(2))
  expect(await screen.findByRole("alert")).toBeTruthy()
  expect(create().disabled).toBe(false)
})

it("needs a name and a template", async () => {
  show()
  await screen.findByRole("radio", { name: "Day" })
  fireEvent.change(screen.getByLabelText("Page name"), { target: { value: "  " } })
  expect(create().disabled).toBe(true)
  cleanup()
  list.mockResolvedValue([])
  show()
  expect(await screen.findByText(/No templates yet/u)).toBeTruthy()
  expect(create().disabled).toBe(true)
})

it("moves template selection with arrow, Home and End keys and uses roving tabIndex", async () => {
  list.mockResolvedValue([
    { name: "Day", path: "Templates/Day.md" },
    { name: "Meeting", path: "Templates/Meeting.md" },
    { name: "Review", path: "Templates/Review.md" },
  ])
  show()
  const day = await screen.findByRole("radio", { name: "Day" })
  const meeting = screen.getByRole("radio", { name: "Meeting" })
  const review = screen.getByRole("radio", { name: "Review" })
  expect(day.tabIndex).toBe(0)
  expect(meeting.tabIndex).toBe(-1)
  expect(review.tabIndex).toBe(-1)

  fireEvent.keyDown(day, { key: "ArrowDown" })
  expect(meeting.getAttribute("aria-checked")).toBe("true")
  expect(meeting.tabIndex).toBe(0)
  expect(day.tabIndex).toBe(-1)
  expect(document.activeElement).toBe(meeting)

  fireEvent.keyDown(meeting, { key: "End" })
  expect(review.getAttribute("aria-checked")).toBe("true")
  expect(document.activeElement).toBe(review)

  fireEvent.keyDown(review, { key: "ArrowDown" })
  expect(day.getAttribute("aria-checked")).toBe("true")
  expect(document.activeElement).toBe(day)

  fireEvent.keyDown(day, { key: "ArrowUp" })
  expect(review.getAttribute("aria-checked")).toBe("true")

  fireEvent.keyDown(review, { key: "Home" })
  expect(day.getAttribute("aria-checked")).toBe("true")
})

it("closes on Escape without reading, and shows a failure when listing templates fails", async () => {
  show()
  const day = await screen.findByRole("radio", { name: "Day" })
  fireEvent.keyDown(day, { key: "Escape" })
  expect(onClose).toHaveBeenCalledOnce()
  expect(read).not.toHaveBeenCalled()
  cleanup()

  list.mockRejectedValue(new Error("boom"))
  show()
  expect(await screen.findByRole("alert")).toBeTruthy()
  expect(create().disabled).toBe(true)
})

it("clears the refusal alert when switching to another template", async () => {
  onCreate.mockReturnValue(false)
  show()
  await screen.findByRole("radio", { name: "Day" })
  fireEvent.click(create())
  expect(await screen.findByRole("alert")).toBeTruthy()
  fireEvent.click(screen.getByRole("radio", { name: "Meeting" }))
  expect(screen.queryByRole("alert")).toBeNull()
})
