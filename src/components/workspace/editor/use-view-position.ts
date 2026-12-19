import * as React from "react"
import type { EditorHandle } from "../tiptap/constants"
import type { MarkdownSelection } from "../tiptap/markdown-selection"
import { useVaultStore } from "../use-vault-store"
import { useViewStateStore } from "../use-view-state-store"
import type { EditorViewSession } from "./editor-view-session"
import {
  captureViewSelection,
  contentFingerprint,
  liveSnapshotFor,
  registerViewPositionCapture,
  resolveViewSelection,
  type ViewPosition,
} from "./view-position"

const SELECTION_SETTLE_MS = 400
const SCROLL_WRITE_MS = 100

/**
 * Writes the first scroll offset at once, then at most the latest one per window. A queued offset
 * or a pending caret is dropped if the note's record or the vault was reset, so neither can bring
 * a removed record back.
 */
function createScrollWriter(docId: string) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let queued: number | undefined
  let written: ViewPosition | undefined
  let vault: string | null = null
  const record = () => useViewStateStore.getState().viewPositions?.[docId]
  const isCurrent = () => record() === written && useVaultStore.getState().vault === vault
  const adopt = () => {
    written = record()
    vault = useVaultStore.getState().vault
  }
  const store = (position: ViewPosition) => {
    useViewStateStore.getState().setViewPosition(docId, position)
    adopt()
  }
  const flush = () => {
    const next = queued
    queued = undefined
    if (next === undefined || !isCurrent() || written?.scrollTop === next) return false
    store({ scrollTop: next })
    return true
  }
  const arm = () => {
    timer = setTimeout(() => {
      timer = undefined
      if (flush()) arm()
    }, SCROLL_WRITE_MS)
  }
  return {
    write(scrollTop: number) {
      if (timer !== undefined) {
        queued = scrollTop
        return
      }
      store({ scrollTop })
      arm()
    },
    flush,
    /** The person moved the caret: a later `select` belongs to the record as it is now. */
    track() {
      if (isCurrent()) return
      queued = undefined
      adopt()
    },
    select(selection: ViewPosition["selection"]) {
      if (isCurrent()) store({ selection })
    },
    stop() {
      clearTimeout(timer)
      timer = undefined
      flush()
    },
  }
}

/** The caret a note had when it was last on screen, mapped onto the text it has now. */
export function restoredViewSelection(
  docId: string | undefined,
  content: string,
): MarkdownSelection | null {
  if (!docId) return null
  const saved = useViewStateStore.getState().viewPositions?.[docId]?.selection
  return saved ? resolveViewSelection(content, saved) : null
}

/**
 * Give a freshly mounted Live editor the exact caret it had, unless the editor already holds
 * one from an eviction. A note that changed meanwhile keeps only the block the caret was in.
 */
export function seedLiveViewSession(
  session: EditorViewSession | undefined,
  docId: string | undefined,
  content: string,
) {
  if (!session || session.saved || !docId) return
  const saved = useViewStateStore.getState().viewPositions?.[docId]?.selection
  const snapshot = liveSnapshotFor(content, saved)
  if (snapshot) session.saved = snapshot
}

/** The scroll offset a note had when it was last on screen. */
export function restoredViewScroll(docId: string | undefined): number | undefined {
  return docId ? useViewStateStore.getState().viewPositions?.[docId]?.scrollTop : undefined
}

interface RecorderOptions {
  enabled: boolean
  docId: string | undefined
  editorRef: React.RefObject<EditorHandle>
  /** The note text the caret offsets refer to. */
  contentRef: React.RefObject<{ content: string }>
  viewSession?: EditorViewSession
  /** Live Preview keeps exact editor positions next to the Markdown offsets. */
  live: boolean
}

/**
 * Phone only. Records the caret of the open note into the view-state store (the session writer
 * persists it) once the selection settles, and on demand before the app goes to the background.
 */
export function useViewPositionRecorder({
  enabled,
  docId,
  editorRef,
  contentRef,
  viewSession,
  live,
}: RecorderOptions) {
  const scroll = React.useMemo(
    () => (enabled && docId ? createScrollWriter(docId) : null),
    [enabled, docId],
  )

  React.useEffect(() => {
    if (!scroll) return
    // Until the person moves the caret, the saved one is still the truth: the editor's own caret
    // is only the start of the note while it mounts and the saved caret is being applied.
    let touched = false
    let pending = false
    const capture = () => {
      scroll.flush()
      pending = false
      if (!touched) return
      const selection = editorRef.current?.getMarkdownSelection?.()
      if (!selection) return
      const content = contentRef.current.content
      const recorded = captureViewSelection(content, selection)
      const snapshot = live ? viewSession?.mounted?.capture() : undefined
      if (snapshot?.kind === "live" && snapshot.block) {
        recorded.live = {
          anchor: snapshot.anchor,
          head: snapshot.head,
          block: snapshot.block,
          fingerprint: contentFingerprint(content),
        }
      }
      scroll.select(recorded)
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    const onSelectionChange = () => {
      const active = document.activeElement
      if (!active?.closest?.(".ProseMirror, .cm-content")) return
      scroll.track()
      touched = true
      pending = true
      clearTimeout(timer)
      timer = setTimeout(capture, SELECTION_SETTLE_MS)
    }
    document.addEventListener("selectionchange", onSelectionChange)
    const unregister = registerViewPositionCapture(capture)
    return () => {
      document.removeEventListener("selectionchange", onSelectionChange)
      clearTimeout(timer)
      scroll.stop()
      if (pending) capture()
      unregister()
    }
  }, [scroll, editorRef, contentRef, viewSession, live])

  return React.useCallback((scrollTop: number) => scroll?.write(scrollTop), [scroll])
}
