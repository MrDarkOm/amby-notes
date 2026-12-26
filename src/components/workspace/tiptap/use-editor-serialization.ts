import type { Editor } from "@tiptap/core"
import type { Node as PMNode } from "@tiptap/pm/model"
import type { Transaction } from "@tiptap/pm/state"
import * as React from "react"

import { errorType, logger } from "@/lib/logger"
import { isMobileShell } from "@/lib/platform"
import { publishBurstDraft } from "../autosave/burst-draft"
import { requestSourceRewriteSnapshot } from "../autosave/source-rewrite"
import { useNoteNoticesStore } from "../note-notices/use-note-notices-store"
import { useDocStore } from "../use-doc-store"
import { useVaultStore } from "../use-vault-store"
import {
  clearEditorTextUnwritten,
  EditorTabKeyContext,
  registerEditorSerialization,
  setEditorTextUnwritten,
  type UnwrittenText,
} from "./editor-serialization-lifecycle"
import { registerEditorUserIntent } from "./editor-user-intent"
import { composeMarkdown, restoreSourceFormatting } from "./markdown"

/** How long after the last edit the document is serialized, in milliseconds. */
export const SERIALIZE_DEBOUNCE_MS = 200
/**
 * Nonstop typing never reaches the debounce: its text goes to the recovery draft this often, so a
 * crash loses about a second and not everything since the last pause.
 */
const BURST_DRAFT_MS = 1_000
/**
 * On a phone the process can be force-stopped without a lifecycle event, so a pause in typing is serialized
 * sooner (the crash-recovery draft follows it) and a long burst is serialized at least this often.
 */
const MOBILE_SERIALIZE_DEBOUNCE_MS = 50
const MOBILE_SERIALIZE_MAX_WAIT_MS = 150

/** Text of an editor that went away before it could be written, by note id. */
interface HeldText {
  generation: number
  doc: PMNode
  /** The Markdown the note held then: the text is an edit of this content and of no other. */
  value: string
  burstDraft: boolean
  release(): void
  /** Another editor shows the text now: the old one must not write or clear anything late. */
  handOver(): void
}
const heldTexts = new Map<string, HeldText>()
/** Mounted editors; one may be on screen before the editor it replaces goes away. */
const adopters = new Set<() => void>()

export interface EditorSerializationOptions {
  /** The Markdown the parent holds; the editor compares what it writes against it. */
  value: string
  noteId?: string
  onChange: (value: string) => void
  onContentDirty?: () => void
  onContentClean?: () => void
}

export interface EditorSerialization {
  /** The Markdown last loaded or published by this editor. */
  currentValue(): string
  /** The person acted on the editor (key, input, paste, cut, drop, undo, an outside control). */
  markUserIntent(): void
  /** `onTransaction` of the editor: a UI or pointer transaction is the person's. */
  handleTransaction(transaction: Transaction): void
  /** `onUpdate` of the editor: a change the person made is queued for serialization. */
  handleUpdate(editor: Editor, transaction: Transaction): void
  /**
   * Serializes a pending edit now; a no-op unless a real edit authorised a write. `false`: the
   * text could not be written; it stays in the editor, the note stays unsaved and says so.
   */
  flush(editor: Editor): boolean
  /**
   * The editor goes away: flush, and hold the text that cannot be written. It still counts as
   * unwritten, is retried by every flush, and goes to the next editor of the note.
   */
  teardown(editor: Editor): void
  /** Takes over the text an earlier editor of this note could not write. */
  adopt(editor: Editor): void
  /**
   * The parent replaced the text (history navigation, a content reset): forget pending work and
   * the person's intent. Returns false when `value` is already what this editor holds.
   */
  acceptExternalValue(value: string): boolean
  /** Forgets the unpublished edits of `noteId`. True when the editor has to show `currentValue()` again. */
  discard(noteId: string): boolean
}

/**
 * The serialization lifecycle of a Live editor: Markdown is written only after a change the
 * person made, deferred because serializing is O(doc size), compared with the loaded source,
 * and flushed before the editor goes away. Menus and pointer heuristics stay in the component.
 */
export function useEditorSerialization(options: EditorSerializationOptions): EditorSerialization {
  const { value, noteId, onChange, onContentDirty, onContentClean } = options
  const valueRef = React.useRef(value)
  const originalValueRef = React.useRef(value)
  const onChangeRef = React.useRef(onChange)
  const onContentDirtyRef = React.useRef(onContentDirty)
  const onContentCleanRef = React.useRef(onContentClean)
  const noteIdRef = React.useRef(noteId)
  const timerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  const maxTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  const documentDirtyRef = React.useRef(false)
  const burstDraftRef = React.useRef(false)
  // One request per loaded text: the first save that may rewrite a block's source.
  const rewriteSnapshotRequestedRef = React.useRef(false)
  const userInteractedRef = React.useRef(false)
  // An editor belongs to the vault it was mounted in, also when it goes away after a switch.
  const [generation] = React.useState(() => useVaultStore.getState().generation)
  const tabKey = React.useContext(EditorTabKeyContext)
  const tabKeyRef = React.useRef(tabKey)
  tabKeyRef.current = tabKey

  React.useEffect(() => {
    onChangeRef.current = onChange
  }, [onChange])
  React.useEffect(() => {
    noteIdRef.current = noteId
  }, [noteId])
  React.useEffect(() => {
    onContentDirtyRef.current = onContentDirty
  }, [onContentDirty])
  React.useEffect(() => {
    onContentCleanRef.current = onContentClean
  }, [onContentClean])

  return React.useMemo<EditorSerialization>(() => {
    const clearTimer = () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current)
        timerRef.current = null
      }
      if (maxTimerRef.current) {
        clearTimeout(maxTimerRef.current)
        maxTimerRef.current = null
      }
    }

    /** The callbacks of this editor belong to its vault: after a switch none of them may run. */
    const leftVault = () => generation !== useVaultStore.getState().generation

    /** The mark this editor set on its note: its text is not written. */
    let failure: { noteId: string; text: UnwrittenText } | null = null
    const mark = (noteId: string, held: boolean) => {
      failure = { noteId, text: { generation, tabKey: tabKeyRef.current, held } }
      setEditorTextUnwritten(noteId, failure.text)
      // A save of older text may have finished since the edit and cleared the mark.
      const docs = useDocStore.getState()
      if (docs.openDocs[noteId]) docs.markUnsaved(noteId)
      useNoteNoticesStore.getState().setSaveFailed(noteId, true)
    }
    /** Says on the note that its text is not saved, or takes that back. */
    const setFailed = (failed: boolean) => {
      if (failed) {
        const noteId = noteIdRef.current
        if (failure || !noteId || leftVault()) return
        mark(noteId, false)
      } else if (failure) {
        const { noteId, text } = failure
        failure = null
        if (clearEditorTextUnwritten(noteId, text)) {
          useNoteNoticesStore.getState().setSaveFailed(noteId, false)
        }
      }
    }

    const serialize = (doc: PMNode) => {
      try {
        const composed = composeMarkdown(doc)
        return {
          composed,
          markdown: restoreSourceFormatting(composed.markdown, originalValueRef.current),
        }
      } catch (error) {
        logger.error("editor.serialize_failed", { errorType: errorType(error) })
        return null
      }
    }

    const draftBurst = (ed: Editor) => {
      maxTimerRef.current = null
      if (leftVault() || !noteIdRef.current || !documentDirtyRef.current || ed.isDestroyed) return
      const markdown = serialize(ed.state.doc)?.markdown
      if (markdown === undefined || markdown === valueRef.current) return
      burstDraftRef.current = true
      publishBurstDraft(noteIdRef.current, markdown)
    }

    /** The text of the burst is gone: its draft must not be offered later. */
    const withdrawBurstDraft = () => {
      if (burstDraftRef.current && noteIdRef.current && !leftVault())
        publishBurstDraft(noteIdRef.current, null)
      burstDraftRef.current = false
    }

    // Serializing is O(doc size); running it on every keystroke lags large notes.
    // Debounce it, and flush on blur/unmount so the save path never loses edits.
    const flush = (ed: Editor) => {
      clearTimer()
      // Source/Live switches and React Fast Refresh both unmount the editor.
      // Serializing an untouched editor during those transitions can persist a
      // transient ProseMirror document and repeatedly materialise blank blocks.
      // Only a real editor update authorises a Markdown write.
      if (!documentDirtyRef.current) return true
      if (leftVault()) {
        documentDirtyRef.current = false
        setFailed(false)
        return true
      }
      if (ed.isDestroyed) return failure === null
      return write(ed.state.doc)
    }

    const write = (doc: PMNode) => {
      const result = serialize(doc)
      if (!result) {
        setFailed(true)
        return false
      }
      const { composed, markdown } = result
      documentDirtyRef.current = false
      if (markdown === valueRef.current) {
        withdrawBurstDraft()
        setFailed(false)
        onContentCleanRef.current?.()
        return true
      }
      // The note holds text the editor would spell differently, and this edit may be the
      // one that rewrites it: the file being replaced must stay recoverable from history.
      if (composed.mayRewriteSource && noteIdRef.current && !rewriteSnapshotRequestedRef.current) {
        rewriteSnapshotRequestedRef.current = true
        requestSourceRewriteSnapshot(noteIdRef.current)
      }
      valueRef.current = markdown
      originalValueRef.current = markdown
      burstDraftRef.current = false
      onChangeRef.current(markdown)
      // Only now: a note locked meanwhile still accepts text marked as unwritten.
      setFailed(false)
      return true
    }

    const hold = (doc: PMNode) => {
      const noteId = failure?.noteId
      if (!noteId) return
      const value = valueRef.current
      // The person chose other content (a restored version, the file on disk), deleted the note
      // or left the vault: the text is no longer an edit of what the note holds.
      const replaced = () =>
        leftVault() || useDocStore.getState().openDocs[noteId]?.content !== value
      if (replaced()) return setFailed(false)

      heldTexts.get(noteId)?.release()
      const dropIfReplaced = () => {
        if (!replaced()) return false
        held.release()
        setFailed(false)
        return true
      }
      const unregister = registerEditorSerialization({
        flush: () => {
          if (dropIfReplaced()) return true
          const written = write(doc)
          if (written) held.release()
          return written
        },
        discard: (id) => {
          if (id !== noteId) return
          held.release()
          withdrawBurstDraft()
          setFailed(false)
        },
      })
      const unsubscribeDocs = useDocStore.subscribe(dropIfReplaced)
      const unsubscribeVault = useVaultStore.subscribe(dropIfReplaced)
      const held: HeldText = {
        generation,
        doc,
        value,
        burstDraft: burstDraftRef.current,
        release: () => {
          unregister()
          unsubscribeDocs()
          unsubscribeVault()
          if (heldTexts.get(noteId) === held) heldTexts.delete(noteId)
        },
        handOver: () => {
          held.release()
          documentDirtyRef.current = false
          failure = null
        },
      }
      heldTexts.set(noteId, held)
      mark(noteId, true)
      for (const adoptHeld of [...adopters]) adoptHeld()
    }

    return {
      currentValue: () => valueRef.current,
      markUserIntent: () => {
        userInteractedRef.current = true
      },
      handleTransaction: (transaction) => {
        if (transaction.getMeta("uiEvent") || transaction.getMeta("pointer")) {
          userInteractedRef.current = true
        }
      },
      handleUpdate: (editor, transaction) => {
        const isUserAction =
          userInteractedRef.current ||
          Boolean(transaction.getMeta("uiEvent") || transaction.getMeta("pointer"))
        if (!isUserAction || leftVault()) return
        documentDirtyRef.current = true
        onContentDirtyRef.current?.()
        if (timerRef.current) clearTimeout(timerRef.current)
        if (isMobileShell()) {
          timerRef.current = setTimeout(() => flush(editor), MOBILE_SERIALIZE_DEBOUNCE_MS)
          maxTimerRef.current ??= setTimeout(() => flush(editor), MOBILE_SERIALIZE_MAX_WAIT_MS)
        } else {
          timerRef.current = setTimeout(() => flush(editor), SERIALIZE_DEBOUNCE_MS)
          maxTimerRef.current ??= setTimeout(() => draftBurst(editor), BURST_DRAFT_MS)
        }
      },
      flush,
      teardown: (ed) => {
        if (flush(ed)) return
        hold(ed.state.doc)
        // The held copy is the edit now; this controller may take it back (a repeated effect).
        documentDirtyRef.current = false
      },
      adopt: (ed) => {
        const noteId = noteIdRef.current
        const held = noteId ? heldTexts.get(noteId) : undefined
        if (!held || held.generation !== generation || held.value !== valueRef.current) return
        if (documentDirtyRef.current || ed.isDestroyed) return
        try {
          // Not checked against the schema: what cannot be written may be just what fails there.
          const doc = ed.schema.nodeFromJSON(held.doc.toJSON())
          ed.view.dispatch(
            ed.state.tr
              .replaceWith(0, ed.state.doc.content.size, doc.content)
              .setMeta("addToHistory", false)
              .setMeta("preventUpdate", true),
          )
        } catch {
          // A plugin whose blocks the text uses is off: the text stays held and is still retried.
          return
        }
        held.handOver()
        burstDraftRef.current = held.burstDraft
        userInteractedRef.current = true
        documentDirtyRef.current = true
        setFailed(true)
      },
      acceptExternalValue: (next) => {
        if (next === valueRef.current) return false
        userInteractedRef.current = false
        documentDirtyRef.current = false
        setFailed(false)
        clearTimer()
        withdrawBurstDraft()
        valueRef.current = next
        originalValueRef.current = next
        rewriteSnapshotRequestedRef.current = false
        return true
      },
      discard: (id) => {
        if (id !== noteIdRef.current || !documentDirtyRef.current) return false
        userInteractedRef.current = false
        documentDirtyRef.current = false
        setFailed(false)
        clearTimer()
        withdrawBurstDraft()
        return true
      },
    }
  }, [generation])
}

/**
 * Ties a mounted editor to the lifecycle: a flush before it goes away, a flush at lifecycle
 * boundaries (window close, visibility hide, vault switch) that happen before React unmounts,
 * and the intent mark for controls that live outside the editor's DOM (EDIT-02). `showText`
 * replaces the document when its unpublished edits are discarded.
 */
export function useEditorSerializationLifecycle(
  editor: Editor | null,
  serialization: EditorSerialization,
  showText?: (markdown: string) => void,
): void {
  const tabKey = React.useContext(EditorTabKeyContext)
  // Flush any pending serialization before this editor instance goes away
  // (document switch, view-mode toggle, tab close) so the latest edit is saved.
  React.useEffect(() => {
    if (!editor || editor.isDestroyed) return
    const adoptHeld = () => serialization.adopt(editor)
    adoptHeld()
    adopters.add(adoptHeld)
    return () => {
      adopters.delete(adoptHeld)
      serialization.teardown(editor)
    }
  }, [editor, serialization])

  // Lifecycle boundaries happen before React unmounts this component, so register the same
  // guarded flush independently of the unmount cleanup above.
  React.useEffect(() => {
    if (!editor || editor.isDestroyed) return
    return registerEditorSerialization({
      flush: () => serialization.flush(editor),
      discard: (noteId) => {
        if (serialization.discard(noteId)) showText?.(serialization.currentValue())
      },
      tabKey,
    })
  }, [editor, serialization, showText, tabKey])

  // Block controls outside the editor DOM mark the person's intent through this (EDIT-02).
  React.useEffect(() => {
    if (!editor || editor.isDestroyed) return
    return registerEditorUserIntent(editor, () => serialization.markUserIntent())
  }, [editor, serialization])
}
