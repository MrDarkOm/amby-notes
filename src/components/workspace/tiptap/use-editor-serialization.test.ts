// @vitest-environment happy-dom
import * as React from "react"
import { act, cleanup, renderHook } from "@testing-library/react"
import { Editor } from "@tiptap/core"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import "@/lib/i18n"
import {
  clearSourceRewriteSnapshots,
  pendingSourceRewriteSnapshot,
} from "../autosave/source-rewrite"
import { flushBeforeLeaving } from "../autosave/autosave-lifecycle"
import { onBurstDraft } from "../autosave/burst-draft"
import { useNoteNoticesStore } from "../note-notices/use-note-notices-store"
import { useDocStore } from "../use-doc-store"
import { useVaultStore } from "../use-vault-store"
import {
  discardEditorText,
  EditorSurfaceContext,
  EditorTabKeyContext,
  flushEditorSerializations,
  flushEditorsOfTab,
  flushNoteText,
  hasUnwrittenEditorText,
  unwrittenEditorText,
} from "./editor-serialization-lifecycle"
import { markEditorUserIntent } from "./editor-user-intent"
import { buildExtensions } from "./extensions"
import { markdownToDoc } from "./markdown"
import {
  SERIALIZE_DEBOUNCE_MS,
  useEditorSerialization,
  useEditorSerializationLifecycle,
  type EditorSerialization,
} from "./use-editor-serialization"

const serializer = vi.hoisted(() => ({ broken: false }))
vi.mock("./markdown", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./markdown")>()
  return {
    ...actual,
    composeMarkdown: (...args: Parameters<typeof actual.composeMarkdown>) => {
      if (serializer.broken) throw new Error("cannot be written")
      return actual.composeMarkdown(...args)
    },
  }
})

const editors: Editor[] = []

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  serializer.broken = false
  useNoteNoticesStore.getState().setSaveFailed("note", false)
  cleanup()
  // Text a test left behind goes with its documents.
  act(() => useDocStore.getState().clearDocs())
  for (const editor of editors.splice(0)) editor.destroy()
  clearSourceRewriteSnapshots()
  vi.useRealTimers()
})

function setup(value: string, noteId?: string, tabKey?: string, surface?: string) {
  const wrapper = ({ children }: { children: React.ReactNode }) =>
    React.createElement(
      EditorSurfaceContext.Provider,
      { value: surface },
      React.createElement(EditorTabKeyContext.Provider, { value: tabKey }, children),
    )
  const onChange = vi.fn()
  const onContentDirty = vi.fn()
  const onContentClean = vi.fn()
  const hook = renderHook(
    (props: { value: string }) => {
      const serialization = useEditorSerialization({
        value: props.value,
        noteId,
        onChange,
        onContentDirty,
        onContentClean,
      })
      return serialization
    },
    { initialProps: { value }, wrapper },
  )
  const serialization = (): EditorSerialization => hook.result.current
  const editor = new Editor({
    element: document.createElement("div"),
    extensions: buildExtensions({ placeholder: "Start", callbacks: { current: {} as never } }),
    content: markdownToDoc(value),
    onTransaction: ({ transaction }) => serialization().handleTransaction(transaction),
    onUpdate: ({ editor: ed, transaction }) => serialization().handleUpdate(ed, transaction),
  })
  editors.push(editor)
  const lifecycle = renderHook(() => useEditorSerializationLifecycle(editor, serialization()), {
    wrapper,
  })
  const insert = (text: string, position = 2) =>
    act(() => {
      editor.view.dispatch(editor.state.tr.insertText(text, position))
    })
  return {
    ...hook,
    editor,
    serialization,
    lifecycle,
    insert,
    onChange,
    onContentDirty,
    onContentClean,
  }
}

it("ignores a change nobody asked for, and writes after the person's intent", () => {
  const { serialization, insert, onChange, onContentDirty } = setup("Hello")
  insert("!")
  vi.advanceTimersByTime(SERIALIZE_DEBOUNCE_MS + 50)
  expect(onContentDirty).not.toHaveBeenCalled()
  expect(onChange).not.toHaveBeenCalled()

  serialization().markUserIntent()
  insert("?")
  expect(onContentDirty).toHaveBeenCalledTimes(1)
  expect(onChange).not.toHaveBeenCalled()
  vi.advanceTimersByTime(SERIALIZE_DEBOUNCE_MS + 50)
  expect(onChange).toHaveBeenCalledTimes(1)
  // The unrequested "!" was part of the document by then, so it is published with the edit.
  expect(onChange).toHaveBeenCalledWith("H?!ello")
})

it("treats a uiEvent or pointer transaction as the person's", () => {
  const { editor, onChange } = setup("Hello")
  act(() => {
    editor.view.dispatch(editor.state.tr.insertText("!", 2).setMeta("uiEvent", "paste"))
  })
  vi.advanceTimersByTime(SERIALIZE_DEBOUNCE_MS + 50)
  expect(onChange).toHaveBeenCalledWith("H!ello")
})

it("restarts the debounce on every edit and publishes once", () => {
  const { serialization, insert, onChange } = setup("Hello")
  serialization().markUserIntent()
  insert("a")
  vi.advanceTimersByTime(SERIALIZE_DEBOUNCE_MS - 50)
  insert("b")
  vi.advanceTimersByTime(SERIALIZE_DEBOUNCE_MS - 50)
  expect(onChange).not.toHaveBeenCalled()
  vi.advanceTimersByTime(100)
  expect(onChange).toHaveBeenCalledTimes(1)
})

it("flush publishes immediately, clears the timer, and a second flush writes nothing", () => {
  const { editor, serialization, insert, onChange } = setup("Hello")
  serialization().markUserIntent()
  insert("!")
  serialization().flush(editor)
  expect(onChange).toHaveBeenCalledTimes(1)
  vi.advanceTimersByTime(SERIALIZE_DEBOUNCE_MS + 50)
  serialization().flush(editor)
  expect(onChange).toHaveBeenCalledTimes(1)
  expect(serialization().currentValue()).toBe("H!ello")
})

it("does not flush a destroyed editor", () => {
  const { editor, serialization, insert, onChange } = setup("Hello")
  serialization().markUserIntent()
  insert("!")
  editor.destroy()
  serialization().flush(editor)
  expect(onChange).not.toHaveBeenCalled()
})

it("reports clean, and does not write, when the edit returns to the published text", () => {
  const { editor, serialization, onChange, onContentClean } = setup("Hello")
  serialization().markUserIntent()
  act(() => {
    editor.view.dispatch(editor.state.tr.insertText("!", 2))
    editor.view.dispatch(editor.state.tr.delete(2, 3))
  })
  vi.advanceTimersByTime(SERIALIZE_DEBOUNCE_MS + 50)
  expect(onChange).not.toHaveBeenCalled()
  expect(onContentClean).toHaveBeenCalledTimes(1)
})

it("asks for a history snapshot once per loaded text when a save may rewrite the source", () => {
  const { editor, serialization, insert, onChange } = setup("* * *\n\ntail", "note-1")
  serialization().markUserIntent()
  insert("!", 6)
  serialization().flush(editor)
  expect(onChange).toHaveBeenCalledWith("* * *\n\ntail!")
  expect(pendingSourceRewriteSnapshot("note-1")).not.toBeNull()
  clearSourceRewriteSnapshots()
  insert("?", 6)
  serialization().flush(editor)
  expect(pendingSourceRewriteSnapshot("note-1")).toBeNull()
})

it("acceptExternalValue forgets pending work and the person's intent", () => {
  const { editor, serialization, insert, onChange, rerender } = setup("Hello")
  serialization().markUserIntent()
  insert("!")
  expect(serialization().acceptExternalValue("Hello")).toBe(false)
  expect(serialization().acceptExternalValue("Loaded")).toBe(true)
  expect(serialization().currentValue()).toBe("Loaded")
  rerender({ value: "Loaded" })
  vi.advanceTimersByTime(SERIALIZE_DEBOUNCE_MS + 50)
  serialization().flush(editor)
  expect(onChange).not.toHaveBeenCalled()
  // The intent is gone too: a later change nobody asked for is not written.
  insert("?")
  vi.advanceTimersByTime(SERIALIZE_DEBOUNCE_MS + 50)
  expect(onChange).not.toHaveBeenCalled()
})

it("lets controls outside the editor mark the person's intent", () => {
  const { editor, insert, onChange } = setup("Hello")
  markEditorUserIntent(editor)
  insert("!")
  vi.advanceTimersByTime(SERIALIZE_DEBOUNCE_MS + 50)
  expect(onChange).toHaveBeenCalledWith("H!ello")
})

it("flushes through the lifecycle registry, and not after the lifecycle is torn down", () => {
  const { serialization, insert, onChange, lifecycle } = setup("Hello")
  serialization().markUserIntent()
  insert("!")
  flushEditorSerializations()
  expect(onChange).toHaveBeenCalledTimes(1)

  serialization().markUserIntent()
  insert("?")
  lifecycle.unmount()
  // Teardown flushes once (the unmount path), then the registry no longer reaches the editor.
  expect(onChange).toHaveBeenCalledTimes(2)
  insert("#")
  flushEditorSerializations()
  expect(onChange).toHaveBeenCalledTimes(2)
})

it("keeps a stable controller across renders", () => {
  const { serialization, rerender } = setup("Hello")
  const first = serialization()
  rerender({ value: "Hello" })
  expect(serialization()).toBe(first)
})

it("on the phone, publishes a pause in typing after 50 ms so a crash draft can follow at once", () => {
  vi.stubEnv("AMBY_SHELL_PLATFORM", "android")
  const { serialization, insert, onChange } = setup("Hello")
  serialization().markUserIntent()
  insert("a")
  vi.advanceTimersByTime(50)
  expect(onChange).toHaveBeenCalledTimes(1)
  vi.unstubAllEnvs()
})

it("on the phone, a burst of typing is still published at least every 150 ms", () => {
  vi.stubEnv("AMBY_SHELL_PLATFORM", "android")
  const { serialization, insert, onChange } = setup("Hello")
  serialization().markUserIntent()
  for (let i = 0; i < 6; i += 1) {
    insert("a")
    vi.advanceTimersByTime(40)
  }
  expect(onChange).toHaveBeenCalledTimes(1)
  vi.unstubAllEnvs()
})

it("on the desktop, a pause of 200 ms serializes and a short burst does not", () => {
  vi.stubEnv("AMBY_SHELL_PLATFORM", "macos")
  const { serialization, insert, onChange } = setup("Hello")
  serialization().markUserIntent()
  for (let i = 0; i < 12; i += 1) {
    insert("a")
    vi.advanceTimersByTime(40)
  }
  expect(onChange).not.toHaveBeenCalled()
  vi.advanceTimersByTime(SERIALIZE_DEBOUNCE_MS)
  expect(onChange).toHaveBeenCalledTimes(1)
  vi.unstubAllEnvs()
})

/** Types without a pause that would reach the debounce. */
function burst(insert: (text: string) => void, letters: number) {
  for (let i = 0; i < letters; i += 1) {
    insert("a")
    vi.advanceTimersByTime(50)
  }
}

it("on the desktop, nonstop typing reaches the recovery draft every second without a save (D01)", () => {
  vi.stubEnv("AMBY_SHELL_PLATFORM", "macos")
  const draft = vi.fn()
  const stop = onBurstDraft(draft)
  const { serialization, insert, onChange } = setup("Hello", "note-1")
  serialization().markUserIntent()
  burst(insert, 63)
  expect(onChange).not.toHaveBeenCalled()
  expect(draft).toHaveBeenCalledTimes(3)
  expect(draft.mock.lastCall?.[0]).toBe("note-1")
  expect((draft.mock.lastCall?.[1] as string).match(/a/g)?.length).toBeGreaterThan(55)

  vi.advanceTimersByTime(5_000)
  expect(draft).toHaveBeenCalledTimes(3)
  expect(onChange).toHaveBeenCalledTimes(1)
  expect((onChange.mock.lastCall?.[0] as string).match(/a/g)).toHaveLength(63)
  stop()
  vi.unstubAllEnvs()
})

it("withdraws the draft of a burst whose text is taken back or replaced (D01)", () => {
  vi.stubEnv("AMBY_SHELL_PLATFORM", "macos")
  const draft = vi.fn()
  const stop = onBurstDraft(draft)
  const { editor, serialization, insert, onChange } = setup("Hello", "note-1")
  serialization().markUserIntent()
  burst(insert, 30)
  expect(draft).toHaveBeenCalledTimes(1)
  act(() => editor.view.dispatch(editor.state.tr.delete(2, 32)))
  vi.advanceTimersByTime(SERIALIZE_DEBOUNCE_MS + 50)
  expect(onChange).not.toHaveBeenCalled()
  expect(draft).toHaveBeenLastCalledWith("note-1", null)
  expect(draft).toHaveBeenCalledTimes(2)

  burst(insert, 30)
  serialization().acceptExternalValue("Other text")
  expect(draft).toHaveBeenCalledTimes(4)
  expect(draft).toHaveBeenLastCalledWith("note-1", null)
  stop()
  vi.unstubAllEnvs()
})

it("says a note that cannot be written is not saved, and keeps it unsaved until it can", async () => {
  const { serialization, editor, insert, onChange, onContentDirty, onContentClean } = setup(
    "Hello",
    "note",
  )
  serializer.broken = true
  act(() => serialization().markUserIntent())
  insert("!")
  expect(() => flushEditorSerializations()).not.toThrow()
  // The failure belongs to this note and to no other.
  expect(flushNoteText("note")).toBe(false)
  expect(flushNoteText("other")).toBe(true)

  expect(useNoteNoticesStore.getState().saveFailed.note).toBe(true)
  expect(onContentDirty).toHaveBeenCalled()
  expect(onContentClean).not.toHaveBeenCalled()
  expect(onChange).not.toHaveBeenCalled()
  expect(serialization().flush(editor)).toBe(false)
  // Leaving would lose the text, and no recovery draft of it could be written: ask first.
  await expect(flushBeforeLeaving(0)).resolves.toMatchObject({ flushed: false, safe: false })

  serializer.broken = false
  expect(serialization().flush(editor)).toBe(true)
  expect(onChange).toHaveBeenCalledWith("H!ello")
  expect(useNoteNoticesStore.getState().saveFailed.note).toBeUndefined()
})

/** An open note, as the workspace holds it: the held text belongs to this content. */
function openDoc(id: string, content: string) {
  useDocStore.getState().setDoc(id, {
    id,
    title: id,
    content,
    source: content,
    path: `/vault/${id}.md`,
    created: "",
    modified: "",
    wordCount: 1,
  })
}

function failToWrite(value: string, tabKey?: string) {
  openDoc("note", value)
  const view = setup(value, "note", tabKey)
  serializer.broken = true
  act(() => view.serialization().markUserIntent())
  view.insert("!")
  return view
}

it("never calls leaving safe after an editor went away with text it could not write (D14)", async () => {
  const { lifecycle, editor, onChange } = failToWrite("Hello")
  lifecycle.unmount()
  editor.destroy()

  await expect(flushBeforeLeaving(0)).resolves.toMatchObject({ flushed: false, safe: false })
  expect(hasUnwrittenEditorText("note")).toBe(true)
  expect(useNoteNoticesStore.getState().saveFailed.note).toBe(true)
  expect(onChange).not.toHaveBeenCalled()

  // The retry needs no editor.
  serializer.broken = false
  await expect(flushBeforeLeaving(0)).resolves.toMatchObject({ safe: true })
  expect(onChange).toHaveBeenCalledExactlyOnceWith("H!ello")
  expect(hasUnwrittenEditorText("note")).toBe(false)
  expect(useNoteNoticesStore.getState().saveFailed.note).toBeUndefined()
  flushEditorSerializations()
  expect(onChange).toHaveBeenCalledOnce()
})

it("gives the text of a failed teardown to the next editor of the note, and only once (D14)", () => {
  const first = failToWrite("Hello", "tab-1")
  first.lifecycle.unmount()

  const other = setup("Other", "other", "tab-2")
  expect(other.editor.getText()).toBe("Other")

  const second = setup("Hello", "note", "tab-3")
  expect(second.editor.getText()).toBe("H!ello")
  expect(flushEditorSerializations()).toBe(false)
  expect(flushEditorsOfTab("tab-3")).toBe(false)

  serializer.broken = false
  expect(flushEditorSerializations()).toBe(true)
  expect(second.onChange).toHaveBeenCalledExactlyOnceWith("H!ello")
  expect(first.onChange).not.toHaveBeenCalled()
  expect(hasUnwrittenEditorText("note")).toBe(false)
})

it("drops the held text when the note was replaced or its vault was left (D14)", async () => {
  failToWrite("Hello").lifecycle.unmount()
  act(() => useDocStore.getState().patchDoc("note", { content: "Restored" }))
  expect(hasUnwrittenEditorText("note")).toBe(false)
  expect(setup("Restored", "note").editor.getText()).toBe("Restored")
  cleanup()

  // The same id in another vault is another note.
  serializer.broken = false
  const old = failToWrite("Hello")
  act(() => useVaultStore.getState().setVault("/copy"))
  old.lifecycle.unmount()
  expect(hasUnwrittenEditorText("note")).toBe(false)
  expect(useNoteNoticesStore.getState().saveFailed.note).toBeUndefined()
  serializer.broken = false
  await expect(flushBeforeLeaving(0)).resolves.toMatchObject({ safe: true })
  expect(old.onChange).not.toHaveBeenCalled()
  expect(setup("Hello", "note").editor.getText()).toBe("Hello")
})

it("answers for one tab without the failure of another (D14)", () => {
  failToWrite("Hello", "tab-1")
  setup("Other", "other", "tab-2")
  expect(flushEditorsOfTab("tab-1")).toBe(false)
  expect(flushEditorsOfTab("tab-2")).toBe(true)
  expect(flushEditorSerializations()).toBe(false)
})

it("does not let an editor that went away write or clear anything for the next one (D14)", () => {
  const first = failToWrite("Hello", "tab-1")
  first.lifecycle.unmount()
  const second = setup("Hello", "note", "tab-2")
  second.insert("?")

  // A late blur of the first editor, when its text could be written again.
  serializer.broken = false
  expect(first.serialization().flush(first.editor)).toBe(true)
  first.lifecycle.unmount()
  expect(first.onChange).not.toHaveBeenCalled()
  expect(unwrittenEditorText("note")).toMatchObject({ tabKey: "tab-2", held: false })
  expect(useNoteNoticesStore.getState().saveFailed.note).toBe(true)

  expect(second.serialization().flush(second.editor)).toBe(true)
  expect(second.onChange).toHaveBeenCalledExactlyOnceWith("H?!ello")
})

it("writes nothing into the next vault when only the vault changed (D14)", () => {
  // No document changes here, so nothing but the generation says the text is out of date.
  const held = failToWrite("Hello")
  held.lifecycle.unmount()
  act(() => useVaultStore.getState().setVault("/next"))
  serializer.broken = false
  expect(flushEditorSerializations()).toBe(true)
  expect(held.onChange).not.toHaveBeenCalled()
  expect(useNoteNoticesStore.getState().saveFailed.note).toBeUndefined()

  // The same for editors still mounted: one whose text could not be written, one with a pending edit.
  const failed = failToWrite("Hello")
  serializer.broken = false
  const pending = setup("Other", "other")
  act(() => pending.serialization().markUserIntent())
  pending.insert("!")
  act(() => useVaultStore.getState().setVault("/after"))
  vi.advanceTimersByTime(SERIALIZE_DEBOUNCE_MS + 1_000)
  failed.lifecycle.unmount()
  pending.lifecycle.unmount()
  expect(flushEditorSerializations()).toBe(true)
  expect(failed.onChange).not.toHaveBeenCalled()
  expect(pending.onChange).not.toHaveBeenCalled()
  expect(useNoteNoticesStore.getState().saveFailed.note).toBeUndefined()
})

it("gives the text to an editor of the note that is already open when the old one goes (D14)", () => {
  const first = failToWrite("Hello", "tab-1")
  const second = setup("Hello", "note", "tab-2")
  expect(second.editor.getText()).toBe("Hello")
  first.lifecycle.unmount()
  expect(second.editor.getText()).toBe("H!ello")
  expect(unwrittenEditorText("note")).toMatchObject({ tabKey: "tab-2", held: false })
  // It goes away in turn: the text is held again, not given back to it.
  second.lifecycle.unmount()
  expect(unwrittenEditorText("note")).toMatchObject({ held: true })
})

it("marks the note unsaved again when a save cleared the mark before the failure (D14)", () => {
  failToWrite("Hello")
  act(() => useDocStore.getState().markSaved("note"))
  expect(flushEditorSerializations()).toBe(false)
  expect(useDocStore.getState().unsavedFileIds.has("note")).toBe(true)
})

it("discards unwritten text of one note, mounted or held, only on request (D14)", () => {
  const { editor, lifecycle, onChange } = failToWrite("Hello")
  flushEditorSerializations()
  act(() => discardEditorText("other"))
  expect(hasUnwrittenEditorText("note")).toBe(true)

  act(() => discardEditorText("note"))
  expect(hasUnwrittenEditorText("note")).toBe(false)
  expect(useNoteNoticesStore.getState().saveFailed.note).toBeUndefined()
  serializer.broken = false
  lifecycle.unmount()
  editor.destroy()
  expect(onChange).not.toHaveBeenCalled()

  const held = failToWrite("Hello")
  held.lifecycle.unmount()
  act(() => discardEditorText("note"))
  serializer.broken = false
  expect(flushEditorSerializations()).toBe(true)
  expect(held.onChange).not.toHaveBeenCalled()
  expect(hasUnwrittenEditorText("note")).toBe(false)
})

/** Two panes of one note, both holding text that could not be written. */
function failInTwoPanes() {
  openDoc("note", "Hello")
  const first = setup("Hello", "note", "tab-1")
  const second = setup("Hello", "note", "tab-2")
  serializer.broken = true
  for (const [pane, typed] of [
    [first, "1"],
    [second, "2"],
  ] as const) {
    act(() => pane.serialization().markUserIntent())
    pane.insert(typed)
  }
  act(() => void flushEditorSerializations())
  return { first, second }
}

/** Writes the text of one pane only; the other serializer still fails. */
function recover(pane: ReturnType<typeof setup>) {
  serializer.broken = false
  act(() => void expect(pane.serialization().flush(pane.editor)).toBe(true))
  serializer.broken = true
}

it.each(["first", "second"] as const)(
  "stays unwritten until both failing panes recover, the %s one first (D17)",
  (order) => {
    const panes = failInTwoPanes()
    const earlier = panes[order]
    const later = order === "first" ? panes.second : panes.first

    recover(earlier)
    expect(hasUnwrittenEditorText("note")).toBe(true)
    expect(useNoteNoticesStore.getState().saveFailed.note).toBe(true)

    recover(later)
    expect(hasUnwrittenEditorText("note")).toBe(false)
    expect(useNoteNoticesStore.getState().saveFailed.note).toBeUndefined()
  },
)

it("keeps the unwritten text of a pane when the other pane publishes (D17)", () => {
  const { first, second } = failInTwoPanes()
  recover(first)

  // The other pane's text reaches this editor as its new value.
  second.rerender({ value: "H1ello" })
  act(() => {
    if (second.serialization().acceptExternalValue("H1ello")) throw new Error("text replaced")
  })
  expect(second.serialization().currentValue()).toBe("H1ello")
  expect(hasUnwrittenEditorText("note")).toBe(true)

  serializer.broken = false
  act(() => void flushEditorSerializations())
  expect(second.onChange).toHaveBeenCalledExactlyOnceWith("H2ello")
  // The replaced text of the other pane goes to History with that save.
  expect(pendingSourceRewriteSnapshot("note")).toBeDefined()
  expect(hasUnwrittenEditorText("note")).toBe(false)
})

it("keeps the held text of a closed pane when the other pane publishes (D17)", () => {
  const { first, second } = failInTwoPanes()
  second.lifecycle.unmount()
  first.onChange.mockImplementation((content: string) =>
    useDocStore.getState().patchDoc("note", { content }),
  )
  recover(first)
  expect(useDocStore.getState().openDocs.note.content).toBe("H1ello")
  expect(hasUnwrittenEditorText("note")).toBe(true)

  serializer.broken = false
  act(() => void flushEditorSerializations())
  expect(second.onChange).toHaveBeenCalledExactlyOnceWith("H2ello")
  expect(hasUnwrittenEditorText("note")).toBe(false)
})

it("keeps the text of both panes when both are closed (D17)", () => {
  const { first, second } = failInTwoPanes()
  first.lifecycle.unmount()
  second.lifecycle.unmount()

  serializer.broken = false
  act(() => void flushEditorSerializations())
  expect(first.onChange).toHaveBeenCalledExactlyOnceWith("H1ello")
  expect(second.onChange).toHaveBeenCalledExactlyOnceWith("H2ello")
  expect(hasUnwrittenEditorText("note")).toBe(false)
})

it("names the note of its failure, not the one it was given since (D17)", () => {
  openDoc("note", "Hello")
  const onChange = vi.fn()
  const hook = renderHook(
    ({ noteId }) => useEditorSerialization({ value: "Hello", noteId, onChange }),
    { initialProps: { noteId: "note" } },
  )
  const editor = new Editor({
    element: document.createElement("div"),
    extensions: buildExtensions({ placeholder: "Start", callbacks: { current: {} as never } }),
    content: markdownToDoc("Hello"),
    onTransaction: ({ transaction }) => hook.result.current.handleTransaction(transaction),
    onUpdate: ({ editor: ed, transaction }) => hook.result.current.handleUpdate(ed, transaction),
  })
  editors.push(editor)
  serializer.broken = true
  act(() => hook.result.current.markUserIntent())
  act(() => editor.view.dispatch(editor.state.tr.insertText("!", 2)))
  act(() => void hook.result.current.flush(editor))
  hook.rerender({ noteId: "other" })
  expect(hook.result.current.noteId()).toBe("note")
  // This editor has no lifecycle to take its mark back.
  serializer.broken = false
  act(() => void hook.result.current.flush(editor))
})

it("stays dirty, marked and retryable when publishing throws (D17)", () => {
  openDoc("note", "Hello")
  const pane = setup("Hello", "note")
  pane.onChange.mockImplementationOnce(() => {
    throw new Error("refused")
  })
  act(() => pane.serialization().markUserIntent())
  pane.insert("!")

  act(() => void expect(pane.serialization().flush(pane.editor)).toBe(false))
  expect(pane.serialization().currentValue()).toBe("Hello")
  expect(hasUnwrittenEditorText("note")).toBe(true)
  expect(useNoteNoticesStore.getState().saveFailed.note).toBe(true)

  act(() => void expect(pane.serialization().flush(pane.editor)).toBe(true))
  expect(pane.onChange).toHaveBeenLastCalledWith("H!ello")
  expect(hasUnwrittenEditorText("note")).toBe(false)
  expect(useNoteNoticesStore.getState().saveFailed.note).toBeUndefined()
})

it("keeps held text through a publish that causes another publish (D17)", () => {
  const { first, second } = failInTwoPanes()
  second.lifecycle.unmount()
  openDoc("other", "Other")
  const other = setup("Other", "other")
  serializer.broken = false
  act(() => other.serialization().markUserIntent())
  other.insert("!")
  first.onChange.mockImplementation((content: string) => {
    // Publishing one note may publish another one before its own text is in the store.
    other.serialization().flush(other.editor)
    useDocStore.getState().patchDoc("note", { content })
  })

  act(() => void first.serialization().flush(first.editor))
  expect(other.onChange).toHaveBeenCalledOnce()
  expect(hasUnwrittenEditorText("note")).toBe(true)
  act(() => void flushEditorSerializations())
  expect(second.onChange).toHaveBeenCalledExactlyOnceWith("H2ello")
})

it("marks its text with the note editor it belongs to (D17)", () => {
  openDoc("note", "Hello")
  const pane = setup("Hello", "note", undefined, "surface-1")
  serializer.broken = true
  act(() => pane.serialization().markUserIntent())
  pane.insert("!")
  act(() => void flushEditorSerializations())
  expect(unwrittenEditorText("note")).toMatchObject({ surface: "surface-1" })
})
