import { emit, listen } from "@tauri-apps/api/event"
import { getAllWindows, getCurrentWindow } from "@tauri-apps/api/window"
import { errorType, logger } from "@/lib/logger"

/**
 * Flushing the pending edits of every window at once (SAVE-04). The window that must not lose text
 * is rarely the one that asks: the update or Start over runs in the settings window, while notes
 * live in the main window and in detached note windows.
 *
 * - `"safe"` mode (updates): accepts edits saved to disk OR persisted in a recovery draft.
 * - `"disk"` mode (Start over): requires every editor in every window to save to disk (a recovery
 *   draft is not enough). Rust also re-verifies cleanliness via `amby:start-over-verify-clean`
 *   while holding `mutation_gate` before deleting anything.
 */
const FLUSH_REQUEST_EVENT = "amby:flush-request"
const FLUSH_DONE_EVENT = "amby:flush-done"
const VERIFY_CLEAN_EVENT = "amby:start-over-verify-clean"
const VERIFY_CLEAN_REPLY_EVENT = "amby:start-over-verify-reply"

/** Windows that never hold edits; the settings window only edits preferences. */
const NON_EDITING_LABELS = new Set(["settings"])
const FLUSH_TIMEOUT_MS = 20_000

type FlushMode = "safe" | "disk"

interface FlushRequest {
  id: string
  mode?: FlushMode
}
interface FlushAnswer {
  id: string
  label: string
  safe: boolean
  flushed?: boolean
}
interface VerifyCleanRequest {
  id: string
}
interface VerifyCleanReply {
  id: string
  label: string
  clean: boolean
}

export interface FlushRequestHandlers {
  /** Strictly flushes every edit to disk (no dirty buffers, no recovery-only fallback). */
  flushToDisk?: () => Promise<boolean>
  /** Synchronous read-only check run while Rust holds `mutation_gate` for Start over. */
  isClean?: () => boolean
}

let localSafeFlush: (() => Promise<boolean>) | null = null
let localDiskFlush: (() => Promise<boolean>) | null = null

/**
 * Answer the requests of other windows with this window's flush. Returns the unsubscribe function.
 * `flush` resolves true when every edit of the window is in its file or in a recovery draft.
 */
export async function answerFlushRequests(
  label: string,
  flush: () => Promise<boolean>,
  handlers?: FlushRequestHandlers,
): Promise<() => void> {
  localSafeFlush = flush
  localDiskFlush = handlers?.flushToDisk ?? null

  const unlistenFlush = await listen<FlushRequest>(FLUSH_REQUEST_EVENT, async (event) => {
    const mode: FlushMode = event.payload.mode === "disk" ? "disk" : "safe"
    let safe = false
    let flushed = false
    try {
      if (mode === "disk") {
        flushed = handlers?.flushToDisk ? await handlers.flushToDisk() : false
        safe = flushed
      } else {
        safe = await flush()
      }
    } catch (error) {
      logger.warn("flush_request.failed", { errorType: errorType(error) })
    }
    await emit(FLUSH_DONE_EVENT, {
      id: event.payload.id,
      label,
      safe,
      flushed,
    } satisfies FlushAnswer)
  })

  const unlistenVerify = await listen<VerifyCleanRequest>(VERIFY_CLEAN_EVENT, async (event) => {
    let clean = false
    try {
      clean = handlers?.isClean ? handlers.isClean() : false
    } catch (error) {
      logger.warn("flush_request.failed", { errorType: errorType(error) })
    }
    await emit(VERIFY_CLEAN_REPLY_EVENT, {
      id: event.payload.id,
      label,
      clean,
    } satisfies VerifyCleanReply)
  })

  return () => {
    if (localSafeFlush === flush) localSafeFlush = null
    if (handlers?.flushToDisk && localDiskFlush === handlers.flushToDisk) localDiskFlush = null
    unlistenFlush()
    unlistenVerify()
  }
}

async function flushAll(mode: FlushMode): Promise<boolean> {
  const own = getCurrentWindow().label
  const expected = new Set(
    (await getAllWindows())
      .map((window) => window.label)
      .filter((label) => label !== own && !NON_EDITING_LABELS.has(label)),
  )
  const ownHandler = mode === "disk" ? localDiskFlush : localSafeFlush
  const ownFlush = ownHandler
    ? ownHandler().catch(() => {
        // Handler error means edits could not be confirmed saved; return false so caller refuses.
        return false
      })
    : Promise.resolve(NON_EDITING_LABELS.has(own) || mode === "safe")
  if (expected.size === 0) return ownFlush

  const id = crypto.randomUUID()
  const cleanup: { unlisten?: () => void; timer?: ReturnType<typeof setTimeout> } = {}
  try {
    const others = new Promise<boolean>((resolve) => {
      cleanup.timer = setTimeout(() => resolve(false), FLUSH_TIMEOUT_MS)
      void listen<FlushAnswer>(FLUSH_DONE_EVENT, (event) => {
        const answer = event.payload
        if (answer.id !== id) return
        const ok = mode === "disk" ? Boolean(answer.flushed) : Boolean(answer.safe)
        if (!ok) return resolve(false)
        expected.delete(answer.label)
        if (expected.size === 0) resolve(true)
      }).then(
        (stop) => {
          cleanup.unlisten = stop
          void emit(FLUSH_REQUEST_EVENT, { id, mode } satisfies FlushRequest).catch(() => {
            // Event emit failure means other windows could not be asked; fail closed.
            resolve(false)
          })
        },
        () => resolve(false),
      )
    })
    const results = await Promise.all([ownFlush, others])
    return results.every(Boolean)
  } finally {
    if (cleanup.timer) clearTimeout(cleanup.timer)
    cleanup.unlisten?.()
  }
}

/**
 * Ask every other editing window to flush and wait for all answers. False when a window could not
 * keep its edits, did not answer in time or the request itself failed: the caller must not replace
 * the program then.
 */
export async function flushEditingWindows(): Promise<boolean> {
  return flushAll("safe")
}

/**
 * Ask every editing window to save every dirty editor to disk (a recovery draft is not enough).
 * Used before Start over so no unsaved text can be dropped.
 */
export async function flushEditingWindowsToDisk(): Promise<boolean> {
  return flushAll("disk")
}
