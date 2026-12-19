import type { MarkdownSelection } from "../tiptap/markdown-selection"
import type { ViewBlock } from "../tiptap/view-block"
import type { EditorViewSnapshot } from "./editor-view-session"

/**
 * Where a person was in a note: the scroll offset and the caret/selection as Markdown source
 * offsets. Source offsets survive a remount, a Live <-> Source switch and a relaunch. `context` is
 * the text just before the caret, used to prove the offset still points at the same place after
 * the note changed.
 */
export interface ViewSelection extends MarkdownSelection {
  context: string
  /** Live Preview only: the exact editor positions, valid while the note text is the same. */
  live?: { anchor: number; head: number; fingerprint: string; block: ViewBlock }
}

/** Tells whether a note is still the text a caret was saved in. */
export function contentFingerprint(content: string): string {
  let hash = 0x811c9dc5
  for (let i = 0; i < content.length; i++) {
    hash = Math.imul(hash ^ content.charCodeAt(i), 0x01000193)
  }
  return `${content.length}:${(hash >>> 0).toString(16)}`
}

/** The Live editor's own snapshot for `content`, marked stale when the note has changed. */
export function liveSnapshotFor(
  content: string,
  selection: ViewSelection | undefined,
): EditorViewSnapshot | null {
  const live = selection?.live
  if (!live) return null
  return {
    kind: "live",
    anchor: live.anchor,
    head: live.head,
    block: live.block,
    stale: live.fingerprint !== contentFingerprint(content),
  }
}

export interface ViewPosition {
  scrollTop?: number
  selection?: ViewSelection
}

export const MAX_VIEW_POSITIONS = 40
const CONTEXT_LENGTH = 24

function clamp(value: number, upper: number) {
  return Math.max(0, Math.min(value, upper))
}

export function captureViewSelection(content: string, selection: MarkdownSelection): ViewSelection {
  const from = clamp(Math.min(selection.from, selection.to), content.length)
  const to = clamp(Math.max(selection.from, selection.to), content.length)
  return { from, to, context: content.slice(Math.max(0, from - CONTEXT_LENGTH), from) }
}

/** The start of the block (paragraph, heading, list...) that holds `offset`. */
function blockStart(content: string, offset: number) {
  const boundary = content.lastIndexOf("\n\n", Math.max(0, offset - 1))
  return boundary < 0 ? 0 : boundary + 2
}

/**
 * Turn a saved selection into offsets valid for `content`. The saved offsets are kept only when
 * the text before them is still the same; otherwise the unique place of that text is followed, and
 * when neither works the caret goes to the start of the nearest block, never to a guessed spot.
 */
export function resolveViewSelection(content: string, saved: ViewSelection): MarkdownSelection {
  const length = Math.max(0, saved.to - saved.from)
  const finish = (from: number) => {
    const start = clamp(from, content.length)
    return { from: start, to: clamp(start + length, content.length) }
  }
  const from = clamp(saved.from, content.length)
  const { context } = saved
  if (!context && from === saved.from) return finish(from)
  if (content.slice(Math.max(0, from - context.length), from) === context && from === saved.from) {
    return finish(from)
  }
  const first = content.indexOf(context)
  if (first >= 0 && first === content.lastIndexOf(context)) return finish(first + context.length)
  const start = blockStart(content, from)
  return { from: start, to: start }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value)
}

function sanitizeSelection(value: unknown): ViewSelection | undefined {
  if (!isRecord(value)) return undefined
  const { from, to, context } = value
  if (typeof from !== "number" || typeof to !== "number" || typeof context !== "string")
    return undefined
  if (!Number.isFinite(from) || !Number.isFinite(to)) return undefined
  const selection: ViewSelection = {
    from: Math.max(0, Math.floor(from)),
    to: Math.max(0, Math.floor(to)),
    context: context.slice(-CONTEXT_LENGTH),
  }
  const live = sanitizeLive(value.live)
  if (live) selection.live = live
  return selection
}

function sanitizeLive(value: unknown): ViewSelection["live"] {
  if (!isRecord(value) || !isRecord(value.block)) return undefined
  const { anchor, head, fingerprint, block } = value
  if (typeof anchor !== "number" || typeof head !== "number" || typeof fingerprint !== "string")
    return undefined
  if (!Number.isFinite(anchor) || !Number.isFinite(head)) return undefined
  if (typeof block.index !== "number" || typeof block.head !== "string") return undefined
  return {
    anchor: Math.max(0, Math.floor(anchor)),
    head: Math.max(0, Math.floor(head)),
    fingerprint,
    block: {
      index: Math.max(0, Math.floor(block.index)),
      head: block.head.slice(0, CONTEXT_LENGTH),
    },
  }
}

/** Read the persisted record defensively: a damaged entry is dropped, never thrown on. */
export function sanitizeViewPositions(raw: unknown): Record<string, ViewPosition> {
  if (!isRecord(raw)) return {}
  const result: Record<string, ViewPosition> = {}
  for (const [id, entry] of Object.entries(raw)) {
    if (!isRecord(entry)) continue
    const position: ViewPosition = {}
    if (typeof entry.scrollTop === "number" && Number.isFinite(entry.scrollTop)) {
      position.scrollTop = Math.max(0, entry.scrollTop)
    }
    const selection = sanitizeSelection(entry.selection)
    if (selection) position.selection = selection
    if (position.scrollTop === undefined && !position.selection) continue
    result[id] = position
    if (Object.keys(result).length >= MAX_VIEW_POSITIONS) break
  }
  return result
}

// Editors register how to read their live caret, so the session writer can capture every open
// note right before the app goes to the background, when the OS may kill the process.
const captures = new Set<() => void>()

export function registerViewPositionCapture(capture: () => void): () => void {
  captures.add(capture)
  return () => {
    captures.delete(capture)
  }
}

export function captureAllViewPositions() {
  for (const capture of captures) {
    try {
      capture()
    } catch {
      // An editor that is being torn down has nothing to capture.
    }
  }
}

/** Desktop never records positions; leave its session file exactly as it was. */
export function positionsForSession(
  positions: Record<string, ViewPosition> | undefined,
): Record<string, ViewPosition> | undefined {
  return positions && Object.keys(positions).length > 0 ? positions : undefined
}
