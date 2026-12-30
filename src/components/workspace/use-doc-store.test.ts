import { beforeEach, describe, expect, it } from "vitest"
import { useDocStore } from "./use-doc-store"

describe("useDocStore external conflicts", () => {
  beforeEach(() => {
    useDocStore.setState({
      openDocs: {},
      unsavedFileIds: new Set(),
      externalConflicts: {},
      activeConflictDialogFileId: null,
    })
  })

  it("tracks a conflict independently from the dirty marker", () => {
    const store = useDocStore.getState()
    store.setDoc("note", {
      id: "note",
      title: "Note",
      content: "local",
      created: "",
      modified: "",
      wordCount: 1,
      path: "/vault/Note.md",
      source: "---\nid: note\n---\nlocal",
    })
    store.markUnsaved("note")
    store.setExternalConflict({
      fileId: "note",
      path: "/vault/Note.md",
      localContent: "local",
      externalContent: "external",
    })

    expect(useDocStore.getState().unsavedFileIds).toEqual(new Set(["note"]))
    expect(useDocStore.getState().externalConflicts.note?.externalContent).toBe("external")

    useDocStore.getState().clearExternalConflict("note")
    expect(useDocStore.getState().externalConflicts).toEqual({})
  })

  it("remaps external conflict path when applyMutation runs", () => {
    const store = useDocStore.getState()
    store.setDoc("survivor", {
      id: "survivor",
      title: "Survivor",
      content: "local",
      created: "",
      modified: "",
      wordCount: 1,
      path: "/vault/Old.md",
      source: "---\nid: survivor\n---\nlocal",
    })
    store.setDoc("deleted", {
      id: "deleted",
      title: "Deleted",
      content: "local",
      created: "",
      modified: "",
      wordCount: 1,
      path: "/vault/Deleted.md",
      source: "---\nid: deleted\n---\nlocal",
    })
    store.setExternalConflict({
      fileId: "survivor",
      path: "/vault/Old.md",
      localContent: "local",
      externalContent: "external",
    })
    store.setExternalConflict({
      fileId: "deleted",
      path: "/vault/Deleted.md",
      localContent: "local",
      externalContent: "external",
    })

    store.applyMutation(["deleted"], (p) => (p === "/vault/Old.md" ? "/vault/New.md" : p))

    const state = useDocStore.getState()
    expect(state.externalConflicts.deleted).toBeUndefined()
    expect(state.externalConflicts.survivor).toEqual({
      fileId: "survivor",
      path: "/vault/New.md",
      localContent: "local",
      externalContent: "external",
    })
  })

  it("evicts only clean buffers after tab usage has been released", () => {
    const store = useDocStore.getState()
    for (const fileId of ["clean", "dirty", "conflicted"]) {
      store.setDoc(fileId, {
        id: fileId,
        title: fileId,
        content: "content",
        created: "",
        modified: "",
        wordCount: 1,
        path: `/vault/${fileId}.md`,
        source: `---\nid: ${fileId}\n---\ncontent`,
      })
    }
    store.markUnsaved("dirty")
    store.setExternalConflict({
      fileId: "conflicted",
      path: "/vault/conflicted.md",
      localContent: "content",
      externalContent: "external",
    })

    store.evictCleanDocs(["clean", "dirty", "conflicted"])

    expect(useDocStore.getState().openDocs).toEqual({
      dirty: expect.any(Object),
      conflicted: expect.any(Object),
    })
  })

  it("dropDocs immediately removes documents, unsaved flags, and conflicts", () => {
    const store = useDocStore.getState()
    store.setDoc("doc-1", {
      id: "doc-1",
      title: "Doc 1",
      content: "content",
      created: "",
      modified: "",
      wordCount: 1,
      path: "/vault/doc-1.md",
      source: "content",
    })
    store.markUnsaved("doc-1")
    store.setExternalConflict({
      fileId: "doc-1",
      path: "/vault/doc-1.md",
      localContent: "content",
      externalContent: null,
    })

    store.dropDocs(["doc-1"])

    const state = useDocStore.getState()
    expect(state.openDocs["doc-1"]).toBeUndefined()
    expect(state.unsavedFileIds.has("doc-1")).toBe(false)
    expect(state.externalConflicts["doc-1"]).toBeUndefined()
  })

  it("applyMutation drops child documents and database documents when directory is deleted", () => {
    const store = useDocStore.getState()
    store.setDoc("database:PaLooVerse", {
      id: "database:PaLooVerse",
      title: "PaLooVerse",
      content: "",
      created: "",
      modified: "",
      wordCount: 0,
      path: "PaLooVerse",
      source: "",
    })
    store.setDoc("child-note", {
      id: "child-note",
      title: "Child",
      content: "child",
      created: "",
      modified: "",
      wordCount: 1,
      path: "PaLooVerse/Child.md",
      source: "child",
    })
    store.setDoc("other-note", {
      id: "other-note",
      title: "Other",
      content: "other",
      created: "",
      modified: "",
      wordCount: 1,
      path: "Other.md",
      source: "other",
    })

    store.applyMutation(["PaLooVerse"], (p) => p)

    const state = useDocStore.getState()
    expect(state.openDocs["database:PaLooVerse"]).toBeUndefined()
    expect(state.openDocs["child-note"]).toBeUndefined()
    expect(state.openDocs["other-note"]).toBeDefined()
  })

  it("manages activeConflictDialogFileId when conflicts arrive, dismiss, or resolve", () => {
    const store = useDocStore.getState()
    expect(store.activeConflictDialogFileId).toBeNull()

    store.setExternalConflict({
      fileId: "doc-1",
      path: "/vault/Doc1.md",
      localContent: "loc1",
      externalContent: "ext1",
    })
    expect(useDocStore.getState().activeConflictDialogFileId).toBe("doc-1")

    // Dismiss dialog
    useDocStore.getState().closeConflictDialog()
    expect(useDocStore.getState().activeConflictDialogFileId).toBeNull()
    expect(useDocStore.getState().externalConflicts["doc-1"]).toBeDefined()

    // Further events update the comparison without reopening a dismissed dialog.
    useDocStore.getState().setExternalConflict({
      fileId: "doc-1",
      path: "/vault/Doc1.md",
      localContent: "newer local draft",
      externalContent: "newer external version",
    })
    expect(useDocStore.getState().activeConflictDialogFileId).toBeNull()

    // Re-open dialog for doc-1
    useDocStore.getState().openConflictDialog("doc-1")
    expect(useDocStore.getState().activeConflictDialogFileId).toBe("doc-1")

    // Clear conflict
    useDocStore.getState().clearExternalConflict("doc-1")
    expect(useDocStore.getState().activeConflictDialogFileId).toBeNull()
    expect(useDocStore.getState().externalConflicts["doc-1"]).toBeUndefined()
  })
})

describe("a deleted file asks for no dialog (К12)", () => {
  const conflict = (fileId: string, externalContent: string | null) => ({
    fileId,
    path: `/vault/${fileId}.md`,
    localContent: "local",
    externalContent,
  })

  it("does not open the conflict dialog for a file that is gone; the card in the notices carries it", () => {
    useDocStore.setState({ externalConflicts: {}, activeConflictDialogFileId: null })
    useDocStore.getState().setExternalConflict(conflict("gone", null))
    expect(useDocStore.getState().externalConflicts.gone).toBeDefined()
    expect(useDocStore.getState().activeConflictDialogFileId).toBeNull()
  })

  it("still opens the dialog for a change on disk while the note is dirty", () => {
    useDocStore.setState({ externalConflicts: {}, activeConflictDialogFileId: null })
    useDocStore.getState().setExternalConflict(conflict("changed", "disk text"))
    expect(useDocStore.getState().activeConflictDialogFileId).toBe("changed")
  })

  it("never moves the dialog on to a deleted file when the one before it is decided", () => {
    useDocStore.setState({ externalConflicts: {}, activeConflictDialogFileId: null })
    const store = useDocStore.getState()
    store.setExternalConflict(conflict("changed", "disk text"))
    store.setExternalConflict(conflict("gone", null))
    useDocStore.getState().clearExternalConflict("changed")
    expect(useDocStore.getState().activeConflictDialogFileId).toBeNull()
    expect(useDocStore.getState().externalConflicts.gone).toBeDefined()
  })

  it("moves activeConflictDialogFileId to another pending conflict or null when dropDocs removes it", () => {
    useDocStore.setState({ openDocs: {}, externalConflicts: {}, activeConflictDialogFileId: null })
    const store = useDocStore.getState()
    store.setExternalConflict(conflict("first", "disk 1"))
    store.setExternalConflict(conflict("gone", null))
    store.setExternalConflict(conflict("second", "disk 2"))
    expect(useDocStore.getState().activeConflictDialogFileId).toBe("first")

    useDocStore.getState().dropDocs(["first"])
    expect(useDocStore.getState().activeConflictDialogFileId).toBe("second")

    useDocStore.getState().dropDocs(["second"])
    expect(useDocStore.getState().activeConflictDialogFileId).toBeNull()
  })

  it("moves activeConflictDialogFileId to another pending conflict or null when applyMutation deletes it", () => {
    useDocStore.setState({ openDocs: {}, externalConflicts: {}, activeConflictDialogFileId: null })
    const store = useDocStore.getState()
    store.setExternalConflict(conflict("first", "disk 1"))
    store.setExternalConflict(conflict("gone", null))
    store.setExternalConflict(conflict("second", "disk 2"))
    expect(useDocStore.getState().activeConflictDialogFileId).toBe("first")

    useDocStore.getState().applyMutation(["first"], (p) => p)
    expect(useDocStore.getState().activeConflictDialogFileId).toBe("second")

    useDocStore.getState().applyMutation(["/vault/second.md"], (p) => p)
    expect(useDocStore.getState().activeConflictDialogFileId).toBeNull()
  })
})
