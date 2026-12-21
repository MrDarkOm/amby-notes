"use client"

import * as React from "react"
import { createPortal } from "react-dom"
import type { EditorFrameProps } from "@/lib/modules/host/editor-types"
import {
  getManagedEditorFrameRegistry,
  NoteProviderFrameOutlet,
  useNoteProviderOutlet,
} from "@/lib/modules/host/plugin-contributions"
import { HostSurfaceContexts, useHostSurfaceContexts } from "./host-surface-contexts"
import { HeadingHintsContext } from "./heading-hints-context"
import { NotePageAboveContext, NotePagesDossierContext } from "./note-pages-context"
import "./register-host-editor-contexts"

const NOOP_UNSUBSCRIBE = () => () => {}
const ZERO_SNAPSHOT = () => 0

interface FrameBridgedContexts {
  headingHints: ReadonlyMap<string, string> | null
  notePageAbove: ((title: string | null) => React.ReactNode) | null
  dossier: boolean
}

interface ReparentSnapshot {
  wasFocused: boolean
  activeElement: HTMLElement | null
  scrollContainer: HTMLElement | null
  scrollTop: number | null
}

type ProseMirrorDomElement = HTMLElement & {
  editor?: {
    isDestroyed: boolean
    view?: {
      composing?: boolean
      focus?: () => void
    }
  }
}

function sameHeadingHints(
  a: ReadonlyMap<string, string> | null,
  b: ReadonlyMap<string, string> | null,
): boolean {
  if (a === b) return true
  if (!a || !b || a.size !== b.size) return false
  for (const [key, value] of a) {
    if (b.get(key) !== value) return false
  }
  return true
}

function findScrollContainer(element: HTMLElement | null): HTMLElement | null {
  return element?.closest<HTMLElement>(".amby-editor-scroll") ?? null
}

function captureReparentSnapshot(hostElement: HTMLElement): ReparentSnapshot {
  const activeElement =
    typeof document !== "undefined" && document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null
  const wasFocused = Boolean(activeElement && hostElement.contains(activeElement))
  const scrollContainer = findScrollContainer(hostElement)
  const scrollTop = scrollContainer ? scrollContainer.scrollTop : null
  return { wasFocused, activeElement, scrollContainer, scrollTop }
}

function restoreReparentSnapshot(hostElement: HTMLElement, snapshot: ReparentSnapshot | null) {
  if (!snapshot) return
  const scrollContainer = snapshot.scrollContainer ?? findScrollContainer(hostElement)
  if (scrollContainer && snapshot.scrollTop !== null) {
    scrollContainer.scrollTop = snapshot.scrollTop
  }
  if (snapshot.wasFocused) {
    const pmDom = hostElement.querySelector<ProseMirrorDomElement>(".ProseMirror")
    if (pmDom?.editor && !pmDom.editor.isDestroyed && pmDom.editor.view?.focus) {
      pmDom.editor.view.focus()
    } else if (snapshot.activeElement && hostElement.contains(snapshot.activeElement)) {
      snapshot.activeElement.focus({ preventScroll: true })
    }
    if (scrollContainer && snapshot.scrollTop !== null) {
      scrollContainer.scrollTop = snapshot.scrollTop
    }
  }
}

function EditorFrameSlot({
  frame,
  onAttach,
  onContextsChange,
}: {
  frame: React.ComponentType<EditorFrameProps>
  onAttach: (slot: HTMLDivElement | null, frame: React.ComponentType<EditorFrameProps>) => void
  onContextsChange: (
    contexts: FrameBridgedContexts,
    frame: React.ComponentType<EditorFrameProps>,
  ) => void
}) {
  const slotRef = React.useRef<HTMLDivElement>(null)
  const headingHints = React.useContext(HeadingHintsContext)
  const notePageAbove = React.useContext(NotePageAboveContext)
  const dossier = React.useContext(NotePagesDossierContext)

  React.useLayoutEffect(() => {
    onContextsChange({ headingHints, notePageAbove, dossier }, frame)
  }, [dossier, frame, headingHints, notePageAbove, onContextsChange])

  React.useLayoutEffect(() => {
    onAttach(slotRef.current, frame)
  }, [frame, onAttach])

  return (
    <>
      <div ref={slotRef} className="contents" data-amby-editor-frame-slot="" />
      {/* Editor bridges render here: as descendants of the frame, which may provide contexts. */}
      <NoteProviderFrameOutlet />
    </>
  )
}

export interface StableEditorFrameProps {
  editorFrame?: React.ComponentType<EditorFrameProps>
  frameProps: Omit<EditorFrameProps, "children">
  editor: React.ReactNode
}

/**
 * Keeps the editor React subtree mounted at a fixed portal location while plugin-contributed
 * `EditorFrame` wrappers appear, reload, or disappear around it.
 */
export function StableEditorFrame({ editorFrame, frameProps, editor }: StableEditorFrameProps) {
  const [editorHostElement] = React.useState<HTMLDivElement>(() => {
    const el = document.createElement("div")
    el.className = "contents"
    el.dataset.ambyEditorHost = ""
    return el
  })

  const managedRegistryGetter = getManagedEditorFrameRegistry(editorFrame)
  const managedRegistry = managedRegistryGetter ? managedRegistryGetter() : undefined
  const registryVersion = React.useSyncExternalStore(
    managedRegistry ? (listener) => managedRegistry.subscribe(listener) : NOOP_UNSUBSCRIBE,
    managedRegistry ? () => managedRegistry.getVersion() : ZERO_SNAPSHOT,
    ZERO_SNAPSHOT,
  )

  const desiredFrame = React.useMemo<React.ComponentType<EditorFrameProps> | null>(() => {
    if (managedRegistryGetter) {
      return managedRegistryGetter()?.getEditorFrames()[0]?.Component ?? null
    }
    return editorFrame ?? null
    // eslint-disable-next-line react-hooks/exhaustive-deps -- registryVersion tracks frame updates
  }, [editorFrame, managedRegistryGetter, registryVersion])

  const composingRef = React.useRef(false)
  const isComposing = React.useCallback(() => {
    if (composingRef.current) return true
    const pmDom = editorHostElement.querySelector<ProseMirrorDomElement>(".ProseMirror")
    return Boolean(pmDom?.editor && !pmDom.editor.isDestroyed && pmDom.editor.view?.composing)
  }, [editorHostElement])

  const [committedFrame, setCommittedFrame] =
    React.useState<React.ComponentType<EditorFrameProps> | null>(() => desiredFrame)
  const committedFrameRef = React.useRef<React.ComponentType<EditorFrameProps> | null>(
    committedFrame,
  )
  const pendingFrameRef = React.useRef<{
    hasPending: boolean
    frame: React.ComponentType<EditorFrameProps> | null
  }>({ hasPending: false, frame: null })
  const pendingSlotRef = React.useRef<{
    slot: HTMLDivElement
    frame: React.ComponentType<EditorFrameProps>
  } | null>(null)
  const restoreSnapshotRef = React.useRef<ReparentSnapshot | null>(null)
  const lastScrollRef = React.useRef<{ container: HTMLElement; top: number } | null>(null)
  const frameContainerRef = React.useRef<HTMLDivElement>(null)
  const fallbackSlotRef = React.useRef<HTMLDivElement | null>(null)
  // Remember the scroll container and offset while the editor host is connected so we can still
  // restore scrollTop if an outgoing plugin frame detaches the host during a commit's mutation
  // phase (before our layout effect runs, after WebKit has already clamped scrollTop to 0).
  React.useEffect(() => {
    const scroller = findScrollContainer(fallbackSlotRef.current)
    if (!scroller) return
    const record = () => {
      if (editorHostElement.isConnected && scroller.clientHeight > 0) {
        lastScrollRef.current = { container: scroller, top: scroller.scrollTop }
      }
    }
    record()
    scroller.addEventListener("scroll", record, { passive: true })
    return () => {
      scroller.removeEventListener("scroll", record)
    }
  }, [editorHostElement])

  const captureSnapshot = React.useCallback((): ReparentSnapshot => {
    if (editorHostElement.isConnected) {
      const snapshot = captureReparentSnapshot(editorHostElement)
      if (snapshot.scrollContainer && snapshot.scrollTop !== null) {
        lastScrollRef.current = {
          container: snapshot.scrollContainer,
          top: snapshot.scrollTop,
        }
      }
      return snapshot
    }
    const scroller =
      findScrollContainer(fallbackSlotRef.current) ?? lastScrollRef.current?.container ?? null
    const scrollTop =
      lastScrollRef.current && lastScrollRef.current.container === scroller
        ? lastScrollRef.current.top
        : scroller
          ? scroller.scrollTop
          : null
    return {
      wasFocused: false,
      activeElement: null,
      scrollContainer: scroller,
      scrollTop,
    }
  }, [editorHostElement])
  // Keep ref pointing at latest callback without making frameProps identity churn on every render.
  const appendMissingHeadingsRef = React.useRef(frameProps.appendMissingHeadings)
  const hasAppendMissingHeadings = Boolean(frameProps.appendMissingHeadings)
  React.useLayoutEffect(() => {
    committedFrameRef.current = committedFrame
  }, [committedFrame])
  React.useLayoutEffect(() => {
    appendMissingHeadingsRef.current = frameProps.appendMissingHeadings
  }, [frameProps.appendMissingHeadings])
  // The editor starts in the fallback slot, frame or not. A ref callback runs while React
  // commits this subtree, before the layout effects of the editor that is rendered after it (the
  // portal below), so the editor's own mount effects (scroll restore, measuring, focus) see
  // its DOM in the document. A frame that is active at mount takes the editor over later.
  const setFallbackSlot = React.useCallback(
    (slot: HTMLDivElement | null) => {
      fallbackSlotRef.current = slot
      if (slot && !editorHostElement.parentNode) slot.appendChild(editorHostElement)
    },
    [editorHostElement],
  )
  const compositionTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)

  const [frameContexts, setFrameContexts] = React.useState<FrameBridgedContexts | null>(null)
  const handleFrameContextsChange = React.useCallback(
    (next: FrameBridgedContexts, frame: React.ComponentType<EditorFrameProps>) => {
      if (committedFrameRef.current !== frame) return
      setFrameContexts((prev) =>
        prev &&
        prev.dossier === next.dossier &&
        sameHeadingHints(prev.headingHints, next.headingHints) &&
        prev.notePageAbove === next.notePageAbove
          ? prev
          : next,
      )
    },
    [],
  )

  const attachToSlot = React.useCallback(
    (slot: HTMLDivElement | null) => {
      if (!slot || !slot.isConnected) return
      if (editorHostElement.parentNode === slot) {
        restoreSnapshotRef.current = null
        return
      }
      pendingSlotRef.current = null
      const snapshot = restoreSnapshotRef.current ?? captureSnapshot()
      restoreSnapshotRef.current = null
      slot.appendChild(editorHostElement)
      restoreReparentSnapshot(editorHostElement, snapshot)
      if (snapshot.scrollContainer && snapshot.scrollTop !== null) {
        lastScrollRef.current = {
          container: snapshot.scrollContainer,
          top: snapshot.scrollTop,
        }
      }
    },
    [captureSnapshot, editorHostElement],
  )

  const attachFrameSlot = React.useCallback(
    (slot: HTMLDivElement | null, frame: React.ComponentType<EditorFrameProps>) => {
      // A stale frame briefly re-rendered inside NoteProvidersBranch while its outlet entry is
      // being removed must never steal the editor host back from the fallback slot or a new frame.
      if (committedFrameRef.current !== frame) return
      if (!slot || !slot.isConnected) return
      if (editorHostElement.parentNode === slot) {
        restoreSnapshotRef.current = null
        return
      }
      if (isComposing()) {
        pendingSlotRef.current = { slot, frame }
        return
      }
      attachToSlot(slot)
    },
    [attachToSlot, editorHostElement, isComposing],
  )

  // Synchronize desiredFrame -> committedFrame in commit phase (never mutate refs or read DOM
  // during render), deferring any wrapper swap while IME composition is active.
  React.useLayoutEffect(() => {
    if (desiredFrame === committedFrame) {
      pendingFrameRef.current = { hasPending: false, frame: null }
      return
    }
    if (isComposing()) {
      pendingFrameRef.current = { hasPending: true, frame: desiredFrame }
      return
    }
    pendingFrameRef.current = { hasPending: false, frame: null }
    pendingSlotRef.current = null
    if (restoreSnapshotRef.current === null) {
      restoreSnapshotRef.current = captureSnapshot()
    }
    committedFrameRef.current = desiredFrame
    if (!desiredFrame) {
      // Immediately reclaim the editor host before the outgoing frame unmounts.
      attachToSlot(fallbackSlotRef.current)
      setFrameContexts(null)
    }
    setCommittedFrame(() => desiredFrame)
  }, [attachToSlot, captureSnapshot, committedFrame, desiredFrame, isComposing])

  // Track IME composition inside the editor host and flush deferred frame changes on compositionend.
  React.useEffect(() => {
    const onCompositionStart = () => {
      composingRef.current = true
      if (compositionTimerRef.current !== null) {
        clearTimeout(compositionTimerRef.current)
        compositionTimerRef.current = null
      }
    }
    const onCompositionEnd = () => {
      composingRef.current = false
      if (compositionTimerRef.current !== null) {
        clearTimeout(compositionTimerRef.current)
      }
      compositionTimerRef.current = setTimeout(() => {
        compositionTimerRef.current = null
        if (isComposing()) return
        if (pendingFrameRef.current.hasPending) {
          const nextFrame = pendingFrameRef.current.frame
          pendingFrameRef.current = { hasPending: false, frame: null }
          if (restoreSnapshotRef.current === null) {
            restoreSnapshotRef.current = captureSnapshot()
          }
          committedFrameRef.current = nextFrame
          setCommittedFrame(() => nextFrame)
          if (!nextFrame) {
            setFrameContexts(null)
          }
        }
        if (pendingSlotRef.current) {
          const { slot, frame } = pendingSlotRef.current
          pendingSlotRef.current = null
          if (slot.isConnected && committedFrameRef.current === frame) {
            attachToSlot(slot)
          }
        }
      }, 0)
    }
    editorHostElement.addEventListener("compositionstart", onCompositionStart, true)
    editorHostElement.addEventListener("compositionend", onCompositionEnd, true)
    return () => {
      editorHostElement.removeEventListener("compositionstart", onCompositionStart, true)
      editorHostElement.removeEventListener("compositionend", onCompositionEnd, true)
      if (compositionTimerRef.current !== null) {
        clearTimeout(compositionTimerRef.current)
        compositionTimerRef.current = null
      }
    }
  }, [attachToSlot, captureSnapshot, editorHostElement, isComposing])

  // Attach into the fallback slot whenever no EditorFrame is active.
  React.useLayoutEffect(() => {
    if (!committedFrame) {
      attachToSlot(fallbackSlotRef.current)
    }
  }, [attachToSlot, committedFrame])

  const slotId = React.useId()
  const ActiveFrame = committedFrame
  const { surfacePortal, notePagesSlot } = useHostSurfaceContexts()
  const stableAppendMissingHeadings = React.useMemo<
    EditorFrameProps["appendMissingHeadings"] | undefined
  >(
    () =>
      hasAppendMissingHeadings
        ? (titles) => appendMissingHeadingsRef.current?.(titles) ?? "blocked"
        : undefined,
    [hasAppendMissingHeadings],
  )
  const renderFrameElement = React.useMemo(
    () =>
      ActiveFrame
        ? () => (
            <HostSurfaceContexts values={{ surfacePortal, notePagesSlot }}>
              <ActiveFrame
                noteId={frameProps.noteId}
                vaultPath={frameProps.vaultPath}
                locked={frameProps.locked}
                content={frameProps.content}
                canJump={frameProps.canJump}
                scrollToHeading={frameProps.scrollToHeading}
                appendMissingHeadings={stableAppendMissingHeadings}
                onOpenNote={frameProps.onOpenNote}
              >
                <EditorFrameSlot
                  frame={ActiveFrame}
                  onAttach={attachFrameSlot}
                  onContextsChange={handleFrameContextsChange}
                />
              </ActiveFrame>
            </HostSurfaceContexts>
          )
        : null,
    [
      ActiveFrame,
      attachFrameSlot,
      frameProps.canJump,
      frameProps.content,
      frameProps.locked,
      frameProps.noteId,
      frameProps.onOpenNote,
      frameProps.scrollToHeading,
      frameProps.vaultPath,
      handleFrameContextsChange,
      notePagesSlot,
      stableAppendMissingHeadings,
      surfacePortal,
    ],
  )

  const renderedInOutlet = useNoteProviderOutlet(
    `editor-frame:${slotId}`,
    frameContainerRef,
    renderFrameElement,
  )

  const outerHeadingHints = React.useContext(HeadingHintsContext)
  const outerNotePageAbove = React.useContext(NotePageAboveContext)
  const outerDossier = React.useContext(NotePagesDossierContext)

  const effectiveHeadingHints =
    ActiveFrame && frameContexts ? frameContexts.headingHints : outerHeadingHints
  const effectiveNotePageAbove =
    ActiveFrame && frameContexts ? frameContexts.notePageAbove : outerNotePageAbove
  const effectiveDossier = ActiveFrame && frameContexts ? frameContexts.dossier : outerDossier

  return (
    <>
      <div ref={frameContainerRef} className="contents" />
      <div ref={setFallbackSlot} className="contents" />
      {!renderedInOutlet && ActiveFrame && (
        <ActiveFrame {...frameProps}>
          <EditorFrameSlot
            frame={ActiveFrame}
            onAttach={attachFrameSlot}
            onContextsChange={handleFrameContextsChange}
          />
        </ActiveFrame>
      )}
      <HeadingHintsContext.Provider value={effectiveHeadingHints}>
        <NotePageAboveContext.Provider value={effectiveNotePageAbove}>
          <NotePagesDossierContext.Provider value={effectiveDossier}>
            {createPortal(editor, editorHostElement)}
          </NotePagesDossierContext.Provider>
        </NotePageAboveContext.Provider>
      </HeadingHintsContext.Provider>
    </>
  )
}
