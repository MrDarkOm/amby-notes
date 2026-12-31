// @vitest-environment happy-dom
// Accepting the external version resolves the conflict, so the recovery draft of the dirty local
// text must go with it: otherwise the next open offers that discarded text again.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import i18n from "@/lib/i18n"

const discardRecoveryDraft = vi.fn(async (_id: string, _scope?: unknown) => {})
vi.mock("@/lib/recovery-drafts", () => ({
  discardRecoveryDraft: (id: string, scope?: unknown) => discardRecoveryDraft(id, scope),
}))

const writeNote = vi.fn(async () => ({ revision: "r3" }))
vi.mock("@/lib/storage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/storage")>()),
  writeNote: (...args: unknown[]) => writeNote(...(args as [])),
}))

import { ExternalConflictDialog } from "./external-conflict-dialog"
import { useDocStore } from "./use-doc-store"
import { useVaultStore } from "./use-vault-store"

// The dialog opens by itself while the person is typing: nothing they type may press a button of it
// or reach the note behind it.
describe("a conflict dialog that opens by itself", () => {
  let editor: HTMLDivElement

  beforeEach(async () => {
    await i18n.changeLanguage("en")
    useVaultStore.setState({ vault: "/v", backendGeneration: 3 } as never)
    editor = document.createElement("div")
    editor.setAttribute("contenteditable", "true")
    editor.tabIndex = -1
    editor.textContent = "local"
    document.body.append(editor)
    editor.focus()
    window.getSelection()?.collapse(editor.firstChild, 5)
  })
  afterEach(() => {
    cleanup()
    editor.remove()
    useDocStore.getState().clearDocs()
  })

  function openConflict(id = "n1") {
    useDocStore.getState().setDoc(id, {
      id,
      title: id,
      content: "local",
      created: "",
      modified: "",
      wordCount: 1,
      path: `/v/${id}.md`,
      source: "local",
      noteId: id,
    })
    useDocStore.getState().markUnsaved(id)
    useDocStore.getState().setExternalConflict({
      fileId: id,
      path: `/v/${id}.md`,
      localContent: "local",
      externalContent: "external",
      externalRevision: "r2",
    })
  }

  it("focuses the dialog itself, not a button, and takes the caret out of the note", async () => {
    render(<ExternalConflictDialog />)
    act(() => openConflict())
    const dialog = screen.getByRole("dialog")
    await waitFor(() => expect(document.activeElement).toBe(dialog))
    expect(window.getSelection()?.rangeCount).toBe(0)
  })

  it("refuses keys and text aimed at the note behind it", async () => {
    render(<ExternalConflictDialog />)
    act(() => openConflict())
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("dialog")))
    const reached = vi.fn()
    editor.addEventListener("keydown", reached)
    expect(fireEvent.keyDown(editor, { key: "a" })).toBe(false)
    expect(fireEvent.keyDown(editor, { key: "Enter" })).toBe(false)
    expect(
      editor.dispatchEvent(
        new InputEvent("beforeinput", {
          bubbles: true,
          cancelable: true,
          inputType: "insertText",
          data: "a",
        }),
      ),
    ).toBe(false)
    expect(reached).not.toHaveBeenCalled()
  })

  it("leaves Tab and Escape working, and the note again once closed", async () => {
    render(<ExternalConflictDialog />)
    act(() => openConflict())
    const dialog = screen.getByRole("dialog")
    await waitFor(() => expect(document.activeElement).toBe(dialog))
    expect(fireEvent.keyDown(dialog, { key: "Tab" })).toBe(true)
    fireEvent.keyDown(dialog, { key: "Escape" })
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(fireEvent.keyDown(editor, { key: "a" })).toBe(true)
  })

  it("starts from the dialog again when the next conflict takes its place", async () => {
    render(<ExternalConflictDialog />)
    act(() => {
      openConflict("n1")
      openConflict("n2")
    })
    const accept = screen.getByRole("button", { name: "Load text from disk" })
    accept.focus()
    fireEvent.click(accept)
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("dialog")))
  })
})

describe("accepting the external version", () => {
  beforeEach(async () => {
    await i18n.changeLanguage("en")
    discardRecoveryDraft.mockClear()
    useVaultStore.setState({ vault: "/v", backendGeneration: 3 } as never)
    useDocStore.getState().setDoc("n1", {
      id: "n1",
      title: "Note",
      content: "local",
      created: "",
      modified: "",
      wordCount: 1,
      path: "/v/Note.md",
      source: "local",
      noteId: "n1",
    })
    useDocStore.getState().markUnsaved("n1")
    useDocStore.getState().setExternalConflict({
      fileId: "n1",
      path: "/v/Note.md",
      localContent: "local",
      externalContent: "external",
      externalRevision: "r2",
    })
  })
  afterEach(() => {
    cleanup()
    useDocStore.getState().clearDocs()
  })

  it("discards the recovery draft of the note under its id and its path", () => {
    render(<ExternalConflictDialog />)
    fireEvent.click(screen.getByRole("button", { name: "Load text from disk" }))
    expect(useDocStore.getState().openDocs.n1.content).toBe("external")
    const scope = { vault: "/v", generation: 3 }
    expect(discardRecoveryDraft).toHaveBeenCalledWith("n1", scope)
    expect(discardRecoveryDraft).toHaveBeenCalledWith("/v/Note.md", scope)
  })
})

describe("keeping the local version", () => {
  beforeEach(async () => {
    await i18n.changeLanguage("en")
    discardRecoveryDraft.mockClear()
    writeNote.mockReset().mockResolvedValue({ revision: "r3" })
    useVaultStore.setState({ vault: "/v", backendGeneration: 3 } as never)
    useDocStore.getState().setDoc("n1", {
      id: "n1",
      title: "Note",
      content: "local",
      created: "",
      modified: "",
      wordCount: 1,
      path: "/v/Note.md",
      source: "local",
      noteId: "n1",
    })
    useDocStore.getState().markUnsaved("n1")
    useDocStore.getState().setExternalConflict({
      fileId: "n1",
      path: "/v/Note.md",
      localContent: "local",
      externalContent: "external",
      externalRevision: "r2",
    })
  })
  afterEach(() => {
    cleanup()
    useDocStore.getState().clearDocs()
  })

  it("discards the recovery draft after saving the local version with no newer edits", async () => {
    render(<ExternalConflictDialog />)
    fireEvent.click(screen.getByRole("button", { name: "Save text from Amby" }))
    await waitFor(() => expect(writeNote).toHaveBeenCalled())
    const scope = { vault: "/v", generation: 3 }
    await waitFor(() => {
      expect(discardRecoveryDraft).toHaveBeenCalledWith("n1", scope)
      expect(discardRecoveryDraft).toHaveBeenCalledWith("/v/Note.md", scope)
    })
  })

  it("keeps the recovery draft when newer edits arrived during the write", async () => {
    writeNote.mockImplementation(async () => {
      useDocStore.getState().patchDoc("n1", { content: "local + newer" })
      return { revision: "r3" }
    })
    render(<ExternalConflictDialog />)
    fireEvent.click(screen.getByRole("button", { name: "Save text from Amby" }))
    await waitFor(() => expect(writeNote).toHaveBeenCalled())
    await waitFor(() => expect(useDocStore.getState().externalConflicts.n1).toBeUndefined())
    expect(discardRecoveryDraft).not.toHaveBeenCalled()
  })
})
