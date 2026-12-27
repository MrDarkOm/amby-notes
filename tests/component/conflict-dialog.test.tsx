// @vitest-environment happy-dom
import { describe, expect, it, beforeEach, afterEach, vi } from "vitest"
import { render, screen, fireEvent, act, cleanup } from "@testing-library/react"
import "@/lib/i18n"
import { ExternalConflictDialog } from "@/components/workspace/external-conflict-dialog"
import { useDocStore } from "@/components/workspace/use-doc-store"
import { useVaultStore } from "@/components/workspace/use-vault-store"
import * as storage from "@/lib/storage"
import { hasUnwrittenEditorText } from "@/components/workspace/tiptap/editor-serialization-lifecycle"
import { AUTOSAVE_CONFLICT_RESOLVED_EVENT } from "@/components/workspace/autosave/conflict-events"
import { mountUnwrittenEditor } from "@/components/workspace/tiptap/unwritten-editor.test-support"

describe("ExternalConflictDialog component", () => {
  beforeEach(() => {
    cleanup()
    useVaultStore.setState({ vault: null, backendGeneration: null })
    act(() => {
      useDocStore.setState({
        openDocs: {
          "note-1": {
            id: "note-1",
            path: "Note 1.md",
            content: "Local draft content",
            title: "Note",
            created: "",
            modified: "",
            wordCount: 3,
            source: "Local draft content",
            revision: "saved-revision",
          },
        },
        externalConflicts: {},
        activeConflictDialogFileId: null,
        unsavedFileIds: new Set(["note-1"]),
      })
    })
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  function showConflict() {
    act(() =>
      useDocStore.getState().setExternalConflict({
        fileId: "note-1",
        path: "Note 1.md",
        localContent: "Local draft content",
        externalContent: "External disk changes",
        externalRevision: "external-revision",
      }),
    )
    render(<ExternalConflictDialog />)
  }

  it("shows two main choices and keeps additional actions collapsed", () => {
    showConflict()
    expect(screen.getByRole("button", { name: "Сохранить текст из Amby" })).toBeTruthy()
    expect(screen.getByRole("button", { name: "Загрузить текст с диска" })).toBeTruthy()
    // happy-dom does not model the browser's native <details> visibility.
    expect(screen.getByText("Другие варианты").closest("details")?.open).toBe(false)
  })

  it("closes with the cross, preserves unsaved edits, and can be reopened explicitly", () => {
    showConflict()
    fireEvent.click(screen.getByRole("button", { name: "Закрыть" }))
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(useDocStore.getState().openDocs["note-1"].content).toBe("Local draft content")
    expect(useDocStore.getState().unsavedFileIds.has("note-1")).toBe(true)
    const conflict = useDocStore.getState().externalConflicts["note-1"]
    expect(conflict).toBeDefined()
    act(() =>
      useDocStore
        .getState()
        .setExternalConflict({ ...conflict, externalContent: "Updated disk text" }),
    )
    expect(screen.queryByRole("dialog")).toBeNull()
    act(() => useDocStore.getState().openConflictDialog("note-1"))
    expect(screen.getByRole("dialog")).toBeTruthy()
    expect(screen.getByText("Updated disk text")).toBeTruthy()
  })

  it("shows the latest local buffer after the user dismissed the conflict and continued editing", () => {
    showConflict()
    fireEvent.click(screen.getByRole("button", { name: "Закрыть" }))
    act(() => {
      useDocStore.getState().patchDoc("note-1", { content: "More recent edits" })
      useDocStore.getState().openConflictDialog("note-1")
    })
    expect(screen.getByText("More recent edits")).toBeTruthy()
    expect(screen.queryByText("Local draft content")).toBeNull()
  })

  it("shows a failed save without discarding either version", async () => {
    vi.spyOn(storage, "writeFile").mockRejectedValue(new Error("disk full"))
    showConflict()
    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: "Сохранить текст из Amby" })),
    )
    expect(screen.getByRole("alert").textContent).toContain("Не удалось сохранить текст")
    expect(useDocStore.getState().externalConflicts["note-1"]).toBeDefined()
    expect(useDocStore.getState().openDocs["note-1"].content).toBe("Local draft content")
    expect(useDocStore.getState().unsavedFileIds.has("note-1")).toBe(true)
  })

  it("refreshes the comparison when the disk changes again before the chosen local save", async () => {
    useVaultStore.setState({ vault: "/vault", backendGeneration: 1 })
    vi.spyOn(storage, "writeNote").mockRejectedValue(
      new storage.NoteRevisionConflictError("new-revision"),
    )
    vi.spyOn(storage, "readNote").mockResolvedValue({
      content: "New disk changes",
      revision: "new-revision",
      source: "New disk source",
    })
    showConflict()
    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: "Сохранить текст из Amby" })),
    )
    expect(screen.getByRole("alert").textContent).toContain("Файл снова изменился")
    expect(screen.getByText("New disk changes")).toBeTruthy()
    expect(useDocStore.getState().externalConflicts["note-1"].externalRevision).toBe("new-revision")
    expect(useDocStore.getState().unsavedFileIds.has("note-1")).toBe(true)
  })

  it("preserves edits that arrive while the local version is saving", async () => {
    let finish!: (value: string) => void
    vi.spyOn(storage, "writeFile").mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    )
    const resolved = vi.fn()
    window.addEventListener(AUTOSAVE_CONFLICT_RESOLVED_EVENT, resolved)
    try {
      showConflict()
      fireEvent.click(screen.getByRole("button", { name: "Сохранить текст из Amby" }))
      expect(screen.queryByRole("button", { name: "Закрыть" })).toBeNull()
      act(() => useDocStore.getState().patchDoc("note-1", { content: "Newer edits during save" }))
      await act(async () => finish(""))
      expect(useDocStore.getState().unsavedFileIds.has("note-1")).toBe(true)
      expect(useDocStore.getState().openDocs["note-1"].content).toBe("Newer edits during save")
      expect((resolved.mock.calls[0][0] as CustomEvent).detail.resolution).toBe("resume")
    } finally {
      window.removeEventListener(AUTOSAVE_CONFLICT_RESOLVED_EVENT, resolved)
    }
  })

  describe("text the editor cannot write (D14)", () => {
    let editor: ReturnType<typeof mountUnwrittenEditor>
    beforeEach(() => {
      useVaultStore.setState({ vault: "/vault", backendGeneration: 1 })
      editor = mountUnwrittenEditor("note-1", "Text only in the editor")
    })
    afterEach(() => act(() => editor.dispose()))

    const click = (name: string) =>
      act(async () => void fireEvent.click(screen.getByText(name, { selector: "button" })))
    const saved = { revision: "written" } as Awaited<ReturnType<typeof storage.writeNote>>

    it.each(["Сохранить текст из Amby", "Объединить вручную", "Сохранить правки отдельным файлом"])(
      "«%s» publishes nothing and leaves the conflict open",
      async (name) => {
        const writeNote = vi.spyOn(storage, "writeNote").mockResolvedValue(saved)
        const saveCopy = vi.spyOn(storage, "saveConflictCopy").mockResolvedValue("copy.md")
        const resolved = vi.fn()
        window.addEventListener(AUTOSAVE_CONFLICT_RESOLVED_EVENT, resolved)
        showConflict()
        await click(name)
        window.removeEventListener(AUTOSAVE_CONFLICT_RESOLVED_EVENT, resolved)

        expect(writeNote).not.toHaveBeenCalled()
        expect(saveCopy).not.toHaveBeenCalled()
        expect(resolved).not.toHaveBeenCalled()
        expect(editor.discard).not.toHaveBeenCalled()
        expect(screen.getByRole("alert")).toBeTruthy()
        const state = useDocStore.getState()
        expect(state.externalConflicts["note-1"]).toBeDefined()
        expect(state.openDocs["note-1"].content).toBe("Local draft content")
        expect(state.openDocs["note-1"].revision).toBe("saved-revision")
        expect(state.unsavedFileIds.has("note-1")).toBe(true)
      },
    )

    it("saves the text of the editor when a retry can write it", async () => {
      const writeNote = vi.spyOn(storage, "writeNote").mockResolvedValue(saved)
      showConflict()
      await click("Сохранить текст из Amby")
      editor.broken = false
      await click("Сохранить текст из Amby")
      expect(writeNote).toHaveBeenCalledOnce()
      expect(writeNote.mock.calls[0][2]).toBe("Text only in the editor")
      expect(useDocStore.getState().unsavedFileIds.has("note-1")).toBe(false)
      expect(useDocStore.getState().externalConflicts["note-1"]).toBeUndefined()
    })

    it("merges the text of the editor when a retry can write it", async () => {
      showConflict()
      await click("Объединить вручную")
      editor.broken = false
      await click("Объединить вручную")
      const { content } = useDocStore.getState().openDocs["note-1"]
      expect(content).toContain("Text only in the editor")
      expect(content).not.toContain("Local draft content")
    })

    it("does not call the note saved when newer text became unwritable during the save", async () => {
      editor.broken = false
      vi.spyOn(storage, "writeNote").mockImplementation(async () => {
        editor.broken = true
        editor.type()
        return saved
      })
      showConflict()
      await click("Сохранить текст из Amby")
      expect(useDocStore.getState().openDocs["note-1"].revision).toBe("written")
      expect(useDocStore.getState().unsavedFileIds.has("note-1")).toBe(true)
    })

    it("discards the text only when the disk version is chosen, also when it equals the buffer", async () => {
      showConflict()
      act(() =>
        useDocStore.getState().setExternalConflict({
          ...useDocStore.getState().externalConflicts["note-1"],
          externalContent: "Local draft content",
        }),
      )
      await click("Загрузить текст с диска")
      expect(editor.discard).toHaveBeenCalledExactlyOnceWith("note-1")
      expect(hasUnwrittenEditorText("note-1")).toBe(false)
      expect(useDocStore.getState().unsavedFileIds.has("note-1")).toBe(false)
      expect(useDocStore.getState().openDocs["note-1"].revision).toBe("external-revision")
    })
  })

  it("does not render when there are no external conflicts", () => {
    const { container } = render(<ExternalConflictDialog />)
    expect(container.firstChild).toBeNull()
  })

  it("renders conflict dialog and resolves via accept external", async () => {
    act(() => {
      useDocStore.getState().setExternalConflict({
        fileId: "note-1",
        path: "Note 1.md",
        localContent: "Local draft content",
        externalContent: "External disk changes",
        externalRevision: "external-revision",
      })
    })

    render(<ExternalConflictDialog />)

    expect(screen.getByText("Обнаружен внешний конфликт")).toBeTruthy()
    expect(screen.getByText("Local draft content")).toBeTruthy()
    expect(screen.getByText("External disk changes")).toBeTruthy()

    const acceptBtn = screen.getByText("Загрузить текст с диска")
    await act(async () => {
      fireEvent.click(acceptBtn)
    })

    const doc = useDocStore.getState().openDocs["note-1"]
    expect(doc?.content).toBe("External disk changes")
    expect(doc?.revision).toBe("external-revision")
    expect(useDocStore.getState().unsavedFileIds.has("note-1")).toBe(false)
    expect(useDocStore.getState().externalConflicts["note-1"]).toBeUndefined()
  })

  it("resolves via merge with conflict markers", async () => {
    act(() => {
      useDocStore.getState().setExternalConflict({
        fileId: "note-1",
        path: "Note 1.md",
        localContent: "Local draft content",
        externalContent: "External disk changes",
        externalRevision: "external-revision",
      })
    })

    render(<ExternalConflictDialog />)

    const mergeBtn = screen.getByText("Объединить вручную")
    await act(async () => {
      fireEvent.click(mergeBtn)
    })

    const doc = useDocStore.getState().openDocs["note-1"]
    expect(doc?.content).toContain("<<<<<<< Local Amby")
    expect(doc?.content).toContain("Local draft content")
    expect(doc?.content).toContain("=======")
    expect(doc?.content).toContain("External disk changes")
    expect(doc?.content).toContain(">>>>>>> External file")
    expect(doc?.revision).toBe("external-revision")
    expect(useDocStore.getState().unsavedFileIds.has("note-1")).toBe(true)
    expect(useDocStore.getState().externalConflicts["note-1"]).toBeUndefined()
  })

  it("opens no window for a file that is gone; its card is in the notices of the note (К12)", () => {
    act(() => {
      useDocStore.getState().setExternalConflict({
        fileId: "note-1",
        path: "Note 1.md",
        localContent: "Local draft content",
        externalContent: null,
      })
    })

    render(<ExternalConflictDialog />)

    expect(screen.queryByText("Файл был удалён вне Amby")).toBeNull()
    expect(screen.queryByRole("dialog")).toBeNull()
    // the conflict stays: autosave stays paused and the text is kept until the person decides
    expect(useDocStore.getState().externalConflicts["note-1"]).toBeDefined()
  })
})
