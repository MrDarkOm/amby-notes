import { afterEach, expect, it, vi } from "vitest"
import { registerAutosaveLifecycle } from "../autosave/autosave-lifecycle"
import { useDocStore } from "../use-doc-store"
import {
  HIDDEN_DOCUMENT_EDITOR_LIMIT,
  DocumentEditorRetention,
  prepareMarkdownEditorEviction,
} from "./document-editor-retention"

afterEach(() => useDocStore.getState().clearDocs())

it("keeps all visible editors and four most recently visible hidden editors across panes", () => {
  const cache = new DocumentEditorRetention()
  const editors = Array.from({ length: HIDDEN_DOCUMENT_EDITOR_LIMIT + 5 }, () => vi.fn(() => true))
  for (const editor of editors) {
    cache.show(editor)
    cache.hide(editor)
  }
  cache.show(editors[0])
  cache.show(editors[1])
  cache.prune()
  expect(editors.map((editor) => editor.mock.calls.length)).toEqual([0, 0, 1, 1, 1, 0, 0, 0, 0])
  cache.hide(editors[0])
  cache.prune()
  expect(editors[5]).toHaveBeenCalledOnce()
  expect(editors[0]).not.toHaveBeenCalled()
  expect(editors[1]).not.toHaveBeenCalled()
})

it("keeps an unsafe older editor mounted and retries it on the next prune", () => {
  const cache = new DocumentEditorRetention()
  const unsafe = vi.fn(() => false)
  cache.show(unsafe)
  cache.hide(unsafe)
  const newer = Array.from({ length: HIDDEN_DOCUMENT_EDITOR_LIMIT }, () => vi.fn(() => true))
  for (const editor of newer) {
    cache.show(editor)
    cache.hide(editor)
  }
  cache.prune()
  expect(unsafe).toHaveBeenCalledOnce()
  for (const editor of newer) expect(editor).not.toHaveBeenCalled()
  unsafe.mockReturnValue(true)
  cache.prune()
  cache.prune()
  expect(unsafe).toHaveBeenCalledTimes(2)
})

it("flushes before capturing and stays mounted while a dirty buffer or save is outstanding", () => {
  const id = "note-1"
  const store = useDocStore.getState()
  store.setDoc(id, {
    id,
    content: "disk",
    source: "disk",
    path: "note.md",
    title: "",
    created: "",
    modified: "",
    wordCount: 1,
  })
  let inFlight = true
  const stop = registerAutosaveLifecycle({
    generation: 1,
    flush: async () => {},
    cancel: () => {},
    hasDirtyBuffers: () => inFlight,
    inspect: () => [
      {
        key: { generation: 1, kind: "markdown", documentId: id },
        version: 1,
        savedVersion: inFlight ? 0 : 1,
        scheduled: false,
        inFlight,
        paused: false,
        dirty: inFlight,
      },
    ],
  })
  const capture = vi.fn(() => ({ kind: "live" as const, anchor: 2, head: 2 }))
  const flush = vi.fn(() => {
    store.patchDoc(id, { content: "latest" })
    store.markUnsaved(id)
    return true
  })
  const session = { mounted: { flush, capture } }
  try {
    expect(prepareMarkdownEditorEviction(id, 1, session)).toBe(false)
    expect(useDocStore.getState().openDocs[id].content).toBe("latest")
    expect(capture).not.toHaveBeenCalled()
    store.markSaved(id)
    flush.mockImplementation(() => true)
    expect(prepareMarkdownEditorEviction(id, 1, session)).toBe(false)
    inFlight = false
    store.setExternalConflict({
      fileId: id,
      path: "note.md",
      localContent: "latest",
      externalContent: "changed",
    })
    expect(prepareMarkdownEditorEviction(id, 1, session)).toBe(false)
    store.clearExternalConflict(id)
    expect(prepareMarkdownEditorEviction(id, 1, session)).toBe(true)
    expect(capture).toHaveBeenCalledOnce()
  } finally {
    stop()
  }
})
