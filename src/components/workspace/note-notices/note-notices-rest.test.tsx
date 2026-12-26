// @vitest-environment happy-dom
// A notice says its title once, when it appears, and then rests as a circle with the icon of its level
// (docs/notices.md, section 7; the owner's decision of 2026-12-22).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import i18n from "@/lib/i18n"
import { useDocStore } from "../use-doc-store"
import { useVaultStore } from "../use-vault-store"
import { useSyncNoticesStore } from "../sync/use-sync-notices-store"
import { NOTICE_TITLE_MS, NoteNotices } from "./note-notices"
import { useNoteNoticesStore } from "./use-note-notices-store"

const PATH = "/vault/идея.md"
const strip = () => screen.getByTestId("note-notices-strip")
const resting = () => strip().getAttribute("data-resting") === "true"
const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms))
const mount = (warningKey: string | null = "workspace.invalidFrontmatter") =>
  render(<NoteNotices document={{ id: PATH, path: PATH }} warningKey={warningKey} />)

beforeEach(async () => {
  await i18n.changeLanguage("ru")
  vi.useFakeTimers()
  useVaultStore.setState({ vault: "/vault" })
  useDocStore.setState({ openDocs: {}, externalConflicts: {}, activeConflictDialogFileId: null })
  useSyncNoticesStore.setState(useSyncNoticesStore.getInitialState())
  useNoteNoticesStore.setState(useNoteNoticesStore.getInitialState())
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe("a notice at rest", () => {
  it("says its title first and then folds into the icon of its level", () => {
    mount()
    expect(resting()).toBe(false)
    wait(NOTICE_TITLE_MS - 100)
    expect(resting()).toBe(false)
    wait(200)
    expect(resting()).toBe(true)
    expect(strip().querySelector("svg")!.classList.contains("lucide-circle-alert")).toBe(true)
    // the button still says what it is about
    expect(strip().getAttribute("title")).toBeTruthy()
    expect(strip().getAttribute("aria-label")).toBe("Уведомления заметки: 1")
  })

  it("says the title again when another notice comes, for the whole time", () => {
    mount()
    wait(NOTICE_TITLE_MS + 100)
    act(() => useNoteNoticesStore.getState().markRestored("идея.md"))
    expect(resting()).toBe(false)
    wait(NOTICE_TITLE_MS - 100)
    expect(resting()).toBe(false)
    wait(200)
    expect(resting()).toBe(true)
  })

  it("does not speak again when a notice only goes away", () => {
    useNoteNoticesStore.getState().markRestored("идея.md")
    mount()
    wait(NOTICE_TITLE_MS + 100)
    act(() => useNoteNoticesStore.getState().clearRestored("идея.md"))
    expect(resting()).toBe(true)
  })

  it("still rests when one of two notices goes away while the title is shown", () => {
    useNoteNoticesStore.getState().markRestored("идея.md")
    mount()
    wait(1_000)
    act(() => useNoteNoticesStore.getState().clearRestored("идея.md"))
    expect(resting()).toBe(false)
    wait(NOTICE_TITLE_MS)
    expect(resting()).toBe(true)
  })

  it("shows the title under the mouse and on keyboard focus", () => {
    mount()
    wait(NOTICE_TITLE_MS + 100)
    fireEvent.pointerEnter(strip(), { pointerType: "mouse" })
    expect(resting()).toBe(false)
    fireEvent.pointerLeave(strip(), { pointerType: "mouse" })
    expect(resting()).toBe(true)
    const matches = vi.spyOn(strip(), "matches").mockReturnValue(true)
    fireEvent.focus(strip())
    expect(resting()).toBe(false)
    fireEvent.blur(strip())
    expect(resting()).toBe(true)
    matches.mockRestore()
  })

  it("opens the cards with one click and rests at once after they are closed: they were read", () => {
    mount()
    wait(NOTICE_TITLE_MS + 100)
    // The button moves when the cards open and close, so the browser may never say the mouse left it.
    fireEvent.pointerEnter(strip(), { pointerType: "mouse" })
    fireEvent.click(strip())
    expect(screen.queryByTestId("note-notices-stack")).not.toBeNull()
    fireEvent.pointerEnter(strip(), { pointerType: "mouse" })
    fireEvent.click(strip())
    expect(screen.queryByTestId("note-notices-stack")).toBeNull()
    expect(resting()).toBe(true)
  })
})

describe("the safety copy that could not be written", () => {
  const line = () => screen.getByTestId("note-notice-recovery-write-failed").textContent
  const open = () => {
    useNoteNoticesStore.getState().setRecoveryProblem(PATH, "write")
    mount(null)
    // A danger card opens the list by itself; a lone warning waits for a click.
    if (strip().getAttribute("aria-expanded") !== "true") fireEvent.click(strip())
  }

  it("says the note is saved as usual while saving works", () => {
    open()
    expect(line()).toContain("Заметка сохраняется как обычно")
  })

  it("does not say so while the note cannot be saved", () => {
    useNoteNoticesStore.setState({ saveFailed: { [PATH]: true } })
    open()
    expect(line()).not.toContain("сохраняется как обычно")
    expect(line()).toContain("Если программа сейчас закроется, последние правки могут пропасть.")
  })
})
