import { type RecoveryEntry } from "@/lib/bindings"
import { commands } from "./ordered-commands"
import { errorType, logger } from "@/lib/logger"
import { isMobileShell } from "@/lib/platform"
import { unwrapCommand } from "@/lib/storage/ipc-result"

/**
 * Crash-recovery journal for editor and canvas buffers that have not reached
 * the filesystem yet. In desktop mode, entries are persisted directly in the
 * vault's `.amby/recovery/` journal. In web/browser mode, entries fall back to
 * `localStorage`.
 */
const PREFIX = "amby:recovery-draft:"
const MAX_AGE_MS = 14 * 24 * 60 * 60 * 1_000
const RECOVERY_DELAY_MS = 500
const RECOVERY_MAX_WAIT_MS = 1_000
// A phone can be force-stopped or killed without a lifecycle event, so its crash draft follows an edit at once.
const MOBILE_RECOVERY_DELAY_MS = 60
const MOBILE_RECOVERY_MAX_WAIT_MS = 150

export interface RecoveryDraft {
  content: string
  savedAt: number
  id?: string
  documentKind?: string
  pathHint?: string
  /** Names this very draft in the journal: a document can have one from each window. */
  contentHash?: string
  /** The revision of the file the draft was written over; absent when the writer did not know it. */
  baseRevision?: string
}

export interface RecoveryScope {
  vault: string | null
  generation: number | null
}

function hasScope(scope?: RecoveryScope): scope is RecoveryScope {
  return Boolean(scope?.vault || (scope?.generation !== null && scope?.generation !== undefined))
}

function scopeKey(scope?: RecoveryScope): string {
  if (!hasScope(scope)) return "legacy"
  return `${scope.vault ?? ""}\u0000${scope.generation ?? ""}`
}

function sameScope(left?: RecoveryScope, right?: RecoveryScope): boolean {
  return scopeKey(left) === scopeKey(right)
}

function legacyPathBelongsToScope(path: string, scope?: RecoveryScope): boolean {
  if (!hasScope(scope)) return true
  if (!scope.vault) return false
  const normalize = (value: string) => value.replace(/\\/g, "/").replace(/\/+$/, "")
  const vault = normalize(scope.vault)
  const candidate = normalize(path)
  return candidate === vault || candidate.startsWith(`${vault}/`)
}

function key(path: string, scope?: RecoveryScope): string {
  if (!hasScope(scope)) return PREFIX + encodeURIComponent(path)
  return PREFIX + encodeURIComponent(`${scopeKey(scope)}\u0000${path}`)
}

function queueKey(id: string, documentKind: string, scope?: RecoveryScope): string {
  return `${scopeKey(scope)}\u0000${documentKind}\u0000${id}`
}

function isDesktop(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window
}

async function persistRecoveryDraft(
  id: string,
  content: string,
  documentKind?: string,
  pathHint?: string,
  scope?: RecoveryScope,
  replaces?: string,
  baseRevision?: string,
): Promise<string | undefined> {
  if (!id) return
  const kind =
    documentKind ??
    (id.endsWith(".canvas") ? "canvas" : id.endsWith(".excalidraw") ? "sketch" : "markdown")
  const hint = pathHint ?? id

  if (isDesktop()) {
    const entry = await unwrapCommand<RecoveryEntry>(
      commands.saveRecovery(
        id,
        kind,
        hint,
        content,
        replaces ?? null,
        scope?.generation ?? null,
        scope?.vault ?? null,
        baseRevision ?? null,
      ),
    )
    return entry.contentHash
  }

  try {
    localStorage.setItem(
      key(id, scope),
      JSON.stringify({
        content,
        savedAt: Date.now(),
        id,
        documentKind: kind,
        pathHint: hint,
        baseRevision,
      } satisfies RecoveryDraft),
    )
    return undefined
  } catch {
    throw new Error("Recovery storage is unavailable")
  }
}

interface RecoveryQueueState {
  id: string
  documentKind: string
  pathHint: string
  content: string
  baseRevision?: string
  version: number
  savedVersion: number
  pendingSince: number | null
  timer: ReturnType<typeof setTimeout> | null
  maxTimer: ReturnType<typeof setTimeout> | null
  inFlight: Promise<{ ok: boolean; contentHash?: string }> | null
  ready: boolean
  scope?: RecoveryScope
  /**
   * The draft of this window in the journal. A write replaces and a discard removes only this one; a
   * draft that another window left stays until the person decides about it.
   */
  persistedContentHash?: string
  lastError?: unknown
}

const recoveryQueue = new Map<string, RecoveryQueueState>()

/** A draft of a document that the journal could not write or could not read. */
export interface RecoveryProblem {
  id: string
  kind: "write" | "read"
  failed: boolean
}

const problemListeners = new Set<(problem: RecoveryProblem) => void>()
const readFailedIds = new Set<string>()

/**
 * Tells the interface when the journal stops or starts being able to write or read the draft of a
 * document. Only a change is reported, so a run of failed attempts is one notice (docs/notices.md, 4).
 */
export function subscribeRecoveryProblems(
  listener: (problem: RecoveryProblem) => void,
): () => void {
  problemListeners.add(listener)
  return () => {
    problemListeners.delete(listener)
  }
}

function announceRecoveryProblem(problem: RecoveryProblem) {
  for (const listener of problemListeners) listener(problem)
}

/** Counts only this renderer's active queue, without reading or exposing drafts. */
export function inspectRecoveryQueue(scope?: RecoveryScope): { pending: number; failed: number } {
  const states = [...recoveryQueue.values()].filter((state) => sameScope(state.scope, scope))
  return {
    pending: states.filter((state) => state.savedVersion < state.version).length,
    failed: states.filter((state) => state.lastError !== undefined).length,
  }
}

function clearRecoveryTimers(state: RecoveryQueueState) {
  if (state.timer) clearTimeout(state.timer)
  if (state.maxTimer) clearTimeout(state.maxTimer)
  state.timer = null
  state.maxTimer = null
}

function latestQueuedDraft(id: string, scope?: RecoveryScope): RecoveryDraft | null {
  const states = [...recoveryQueue.values()].filter(
    (state) => state.id === id && sameScope(state.scope, scope),
  )
  const state = states.sort((left, right) => right.version - left.version)[0]
  if (!state || state.savedVersion >= state.version) return null
  return {
    id: state.id,
    content: state.content,
    savedAt: Date.now(),
    documentKind: state.documentKind,
    pathHint: state.pathHint,
    baseRevision: state.baseRevision,
  }
}

function startRecoverySave(state: RecoveryQueueState) {
  if (state.inFlight || !state.ready || state.savedVersion >= state.version) return
  state.ready = false
  const version = state.version
  const snapshot = {
    id: state.id,
    content: state.content,
    documentKind: state.documentKind,
    pathHint: state.pathHint,
    baseRevision: state.baseRevision,
  }
  const promise = persistRecoveryDraft(
    snapshot.id,
    snapshot.content,
    snapshot.documentKind,
    snapshot.pathHint,
    state.scope,
    state.persistedContentHash,
    snapshot.baseRevision,
  ).then(
    (contentHash) => ({ ok: true, contentHash }),
    (error) => {
      const wasFailing = state.lastError !== undefined
      state.lastError = error
      logger.warn("recovery.write_failed", { errorType: errorType(error) })
      if (!wasFailing) announceRecoveryProblem({ id: state.id, kind: "write", failed: true })
      return { ok: false, contentHash: undefined }
    },
  )
  state.inFlight = promise
  void promise.then((succeeded) => {
    if (state.inFlight !== promise) return
    state.inFlight = null
    if (!succeeded.ok) {
      // A newer mobile edit may already be waiting behind this failed request.
      if (state.version > version && !state.timer && !state.maxTimer) startRecoverySave(state)
      return
    }
    state.savedVersion = Math.max(state.savedVersion, version)
    state.persistedContentHash = succeeded.contentHash
    if (state.lastError !== undefined) {
      announceRecoveryProblem({ id: state.id, kind: "write", failed: false })
    }
    state.lastError = undefined
    if (state.savedVersion < state.version) {
      // A newer snapshot arrived while the write was on disk. Its existing
      // timer/maxWait window remains authoritative.
      if (!state.timer && !state.maxTimer) startRecoverySave(state)
    } else {
      state.pendingSince = null
      clearRecoveryTimers(state)
    }
  })
}

function scheduleQueuedRecoveryDraft(
  id: string,
  content: string,
  documentKind: string,
  pathHint: string,
  scope?: RecoveryScope,
  baseRevision?: string,
) {
  const idKey = queueKey(id, documentKind, scope)
  let state = recoveryQueue.get(idKey)
  const now = Date.now()
  const mobile = isMobileShell()
  const delayMs = mobile ? MOBILE_RECOVERY_DELAY_MS : RECOVERY_DELAY_MS
  const maxWaitMs = mobile ? MOBILE_RECOVERY_MAX_WAIT_MS : RECOVERY_MAX_WAIT_MS
  if (!state) {
    state = {
      id,
      documentKind,
      pathHint,
      content,
      baseRevision,
      version: 1,
      savedVersion: 0,
      pendingSince: null,
      timer: null,
      maxTimer: null,
      inFlight: null,
      ready: true,
      scope,
    }
    recoveryQueue.set(idKey, state)
    startRecoverySave(state)
    return
  }

  state.version += 1
  state.content = content
  state.baseRevision = baseRevision
  state.pathHint = pathHint
  state.pendingSince ??= now
  state.ready = true
  // Live Preview already waits for a pause before publishing Markdown. A second delay here
  // leaves another word unprotected on Android. An in-flight write still coalesces later edits.
  if (mobile && documentKind === "markdown") {
    startRecoverySave(state)
    return
  }
  if (!state.timer) {
    state.timer = setTimeout(() => {
      state!.timer = null
      state!.ready = true
      startRecoverySave(state!)
    }, delayMs)
  }
  if (!state.maxTimer) {
    state.maxTimer = setTimeout(
      () => {
        state!.maxTimer = null
        if (state!.timer) clearTimeout(state!.timer)
        state!.timer = null
        state!.ready = true
        startRecoverySave(state!)
      },
      Math.max(0, maxWaitMs - (now - (state.pendingSince ?? now))),
    )
  }
}

/** Queue a crash-recovery snapshot without making every editor change an IPC write. */
export function scheduleRecoveryDraft(
  id: string,
  content: string,
  documentKind?: string,
  pathHint?: string,
  scope?: RecoveryScope,
  baseRevision?: string,
): void {
  if (!id) return
  const kind =
    documentKind ??
    (id.endsWith(".canvas") ? "canvas" : id.endsWith(".excalidraw") ? "sketch" : "markdown")
  scheduleQueuedRecoveryDraft(id, content, kind, pathHint ?? id, scope, baseRevision)
}

/**
 * A save wrote `written` and the file now has `revision`. A draft that says more was typed over that
 * file, so it carries the new revision: the save itself is not a change the draft does not know.
 */
export function rebaseRecoveryDraft(
  id: string,
  revision: string,
  written: string,
  scope?: RecoveryScope,
): void {
  for (const state of recoveryQueue.values()) {
    if (state.id !== id || state.documentKind !== "markdown" || !sameScope(state.scope, scope))
      continue
    state.baseRevision = revision
    if (state.content === written) continue
    state.version += 1
    state.ready = true
    startRecoverySave(state)
  }
}

/** Persist the latest queued snapshot before a lifecycle boundary. */
export async function flushRecoveryDraft(
  id: string,
  documentKind?: string,
  scope?: RecoveryScope,
): Promise<void> {
  const states = [...recoveryQueue.values()].filter(
    (state) =>
      state.id === id &&
      sameScope(state.scope, scope) &&
      (!documentKind || state.documentKind === documentKind),
  )
  for (const state of states) {
    clearRecoveryTimers(state)
    state.ready = true
    while (state.inFlight || state.savedVersion < state.version) {
      startRecoverySave(state)
      const inFlight = state.inFlight
      if (!inFlight) break
      const succeeded = await inFlight
      if (!succeeded.ok) {
        throw state.lastError ?? new Error("Recovery storage is unavailable")
      }
    }
  }
}

export async function flushAllRecoveryDrafts(scope?: RecoveryScope): Promise<void> {
  const states = [...recoveryQueue.values()].filter((state) => sameScope(state.scope, scope))
  await Promise.all(
    states.map((state) => flushRecoveryDraft(state.id, state.documentKind, state.scope)),
  )
}

/** Immediate API retained for recovery restore/remap paths that need durable completion. */
export async function saveRecoveryDraft(
  id: string,
  content: string,
  documentKind?: string,
  pathHint?: string,
  scope?: RecoveryScope,
  baseRevision?: string,
): Promise<void> {
  if (!id) return
  const kind =
    documentKind ??
    (id.endsWith(".canvas") ? "canvas" : id.endsWith(".excalidraw") ? "sketch" : "markdown")
  scheduleQueuedRecoveryDraft(id, content, kind, pathHint ?? id, scope, baseRevision)
  await flushRecoveryDraft(id, kind, scope)
}

export async function readRecoveryDraft(
  id: string,
  scope?: RecoveryScope,
): Promise<RecoveryDraft | null> {
  if (!id) return null
  return latestQueuedDraft(id, scope) ?? (await readStoredDraft(id, scope))
}

/** The draft of an open document that this window did not write: another window left it. */
export async function readLeftRecoveryDraft(
  id: string,
  scope?: RecoveryScope,
): Promise<RecoveryDraft | null> {
  if (!id || !isDesktop()) return null
  return readStoredDraft(id, scope, ownContentHash(id, scope))
}

function ownContentHash(id: string, scope?: RecoveryScope): string | undefined {
  return recoveryVersions(id, scope).find(([state]) => state.persistedContentHash)?.[0]
    .persistedContentHash
}

/** The notes whose draft this window wrote and did not save or drop: what it leaves when it closes. */
export function draftsLeftByThisWindow(): { vault: string | null; ids: string[] }[] {
  const left = new Map<string | null, string[]>()
  for (const state of recoveryQueue.values()) {
    if (state.documentKind !== "markdown" || !state.persistedContentHash) continue
    const vault = state.scope?.vault ?? null
    left.set(vault, [...(left.get(vault) ?? []), state.id])
  }
  return [...left].map(([vault, ids]) => ({ vault, ids }))
}

/**
 * The person took a found draft as the text of the document: from now on it is this window's draft, so
 * the next one replaces it and a successful save removes it.
 */
export function adoptRecoveryDraft(id: string, found: RecoveryDraft, scope?: RecoveryScope): void {
  if (!found.contentHash) return
  const ownerId = found.id ?? id
  const documentKind = found.documentKind ?? "markdown"
  const idKey = queueKey(ownerId, documentKind, scope)
  // A draft of this window is already there: the found one stays in the journal and is offered again.
  if (recoveryQueue.has(idKey)) return
  recoveryQueue.set(idKey, {
    id: ownerId,
    documentKind,
    pathHint: found.pathHint ?? id,
    content: found.content,
    baseRevision: found.baseRevision,
    version: 1,
    savedVersion: 1,
    pendingSince: null,
    timer: null,
    maxTimer: null,
    inFlight: null,
    ready: true,
    scope,
    persistedContentHash: found.contentHash,
  })
}

async function readStoredDraft(
  id: string,
  scope?: RecoveryScope,
  except?: string,
): Promise<RecoveryDraft | null> {
  if (isDesktop()) {
    try {
      const entry = await unwrapCommand<RecoveryEntry | null>(
        commands.readRecovery(id, except ?? null, scope?.generation ?? null, scope?.vault ?? null),
      )
      settleReadProblem(id)
      if (!entry) return null
      return {
        content: entry.content,
        savedAt: entry.savedAtMs,
        id: entry.id,
        documentKind: entry.documentKind,
        pathHint: entry.pathHint,
        contentHash: entry.contentHash,
        baseRevision: entry.baseRevision ?? undefined,
      }
    } catch (error) {
      reportReadProblem(id, error)
      return null
    }
  }

  try {
    const rawKey = key(id, scope)
    const raw = localStorage.getItem(rawKey)
    if (!raw) {
      settleReadProblem(id)
      return null
    }
    const draft: unknown = JSON.parse(raw)
    if (
      !draft ||
      typeof draft !== "object" ||
      typeof (draft as RecoveryDraft).content !== "string" ||
      typeof (draft as RecoveryDraft).savedAt !== "number" ||
      Date.now() - (draft as RecoveryDraft).savedAt > MAX_AGE_MS
    ) {
      localStorage.removeItem(rawKey)
      return null
    }
    settleReadProblem(id)
    return draft as RecoveryDraft
  } catch (error) {
    reportReadProblem(id, error)
    return null
  }
}

/**
 * A draft that cannot be read is not a missing draft: the person is told that a draft may exist, and
 * the cause goes to the debug log with a code.
 */
function reportReadProblem(id: string, error: unknown) {
  logger.warn("recovery.read_failed", { errorType: errorType(error) })
  if (readFailedIds.has(id)) return
  readFailedIds.add(id)
  announceRecoveryProblem({ id, kind: "read", failed: true })
}

function settleReadProblem(id: string) {
  if (!readFailedIds.delete(id)) return
  announceRecoveryProblem({ id, kind: "read", failed: false })
}

async function deleteStoredDraft(id: string, contentHash: string, scope?: RecoveryScope) {
  try {
    await unwrapCommand(
      commands.deleteRecovery(id, contentHash, scope?.generation ?? null, scope?.vault ?? null),
    )
  } catch {
    // Best-effort cleanup: a draft that stays is only offered again.
  }
}

/**
 * Drop the draft of this window, and `found` when the person decided about a draft that was read from
 * the journal. A draft of another window that nobody decided about is never removed here.
 */
export async function discardRecoveryDraft(
  id: string,
  scope?: RecoveryScope,
  found?: RecoveryDraft | null,
): Promise<void> {
  if (!id) return

  const states = [...recoveryQueue.values()].filter(
    (state) => state.id === id && sameScope(state.scope, scope),
  )
  let canRemoveLocalStorage = true
  for (const state of states) {
    const version = state.version
    clearRecoveryTimers(state)
    // Completion may start the pending replacement before this continuation runs.
    // Wait for its hash too, unless the user has typed again since the discard.
    while (state.inFlight && state.version === version) await state.inFlight
    if (state.version !== version) {
      canRemoveLocalStorage = false
      continue
    }
    if (isDesktop() && state.persistedContentHash)
      await deleteStoredDraft(id, state.persistedContentHash, scope)
    if (
      state.version === version &&
      recoveryQueue.get(queueKey(state.id, state.documentKind, scope)) === state
    ) {
      recoveryQueue.delete(queueKey(state.id, state.documentKind, scope))
    }
  }

  if (isDesktop() && found?.contentHash)
    await deleteStoredDraft(found.id ?? id, found.contentHash, scope)

  try {
    if (canRemoveLocalStorage) localStorage.removeItem(key(id, scope))
  } catch {
    // Best-effort cleanup.
  }
}

function recoveryVersions(id: string, scope?: RecoveryScope) {
  return [...recoveryQueue.values()]
    .filter((state) => state.id === id && sameScope(state.scope, scope))
    .map((state) => [state, state.version] as const)
}

function recoveryVersionsMatch(
  id: string,
  scope: RecoveryScope | undefined,
  snapshot: ReturnType<typeof recoveryVersions>,
) {
  const current = recoveryVersions(id, scope)
  return (
    current.length === snapshot.length &&
    snapshot.every(
      ([state, version]) =>
        current.some(([currentState]) => currentState === state) && state.version === version,
    )
  )
}

/** On the desktop the queue knows the draft of this window; the journal can hold others too. */
async function readOwnDraft(id: string, scope?: RecoveryScope): Promise<RecoveryDraft | null> {
  if (!isDesktop()) return readRecoveryDraft(id, scope)
  const state = recoveryVersions(id, scope)[0]?.[0]
  return state
    ? {
        id,
        content: state.content,
        savedAt: Date.now(),
        documentKind: state.documentKind,
        pathHint: state.pathHint,
        baseRevision: state.baseRevision,
      }
    : null
}

async function moveLeftDrafts(
  fromId: string,
  toId: string,
  documentKind?: string,
  newPathHint?: string,
  scope?: RecoveryScope,
) {
  // Each pass moves one draft; the bound only guards against a journal that refuses the removal.
  for (let pass = 0; pass < 10; pass++) {
    const left = await readLeftRecoveryDraft(fromId, scope)
    // Found through its path hint: it is filed under the ID of its note, which does not change.
    if (!left?.contentHash || left.id !== fromId) return
    try {
      await persistRecoveryDraft(
        toId,
        left.content,
        documentKind ?? left.documentKind,
        newPathHint ?? toId,
        scope,
        undefined,
        left.baseRevision,
      )
    } catch (error) {
      logger.warn("recovery.move_failed", { errorType: errorType(error) })
      return
    }
    await deleteStoredDraft(fromId, left.contentHash, scope)
  }
}

/** Move a draft alongside a renamed or moved document without losing recovery. */
export async function remapRecoveryDraft(
  fromId: string,
  toId: string,
  documentKind?: string,
  newPathHint?: string,
  scope?: RecoveryScope,
): Promise<void> {
  // The drafts other windows left keep their owner: they move with the document as they are.
  if (fromId !== toId && isDesktop())
    await moveLeftDrafts(fromId, toId, documentKind, newPathHint, scope)
  if (isDesktop() && recoveryVersions(fromId, scope).length === 0) return
  if (fromId === toId) {
    if (newPathHint) {
      const versions = recoveryVersions(fromId, scope)
      const draft = await readOwnDraft(fromId, scope)
      if (!recoveryVersionsMatch(fromId, scope, versions)) return
      if (draft && draft.pathHint !== newPathHint) {
        await saveRecoveryDraft(
          fromId,
          draft.content,
          documentKind ?? draft.documentKind,
          newPathHint,
          scope,
          draft.baseRevision,
        )
      }
    }
    return
  }
  const versions = recoveryVersions(fromId, scope)
  const draft = await readOwnDraft(fromId, scope)
  if (!draft) return
  // A destination draft may belong to a newer edit (or another recovered
  // document). Never replace it with a snapshot captured before this await.
  // Keep the source too: its contents may be independently recoverable.
  const destination = isDesktop() ? null : await readRecoveryDraft(toId, scope)
  const destinationQueued = [...recoveryQueue.values()].some(
    (state) => state.id === toId && sameScope(state.scope, scope),
  )
  if (destination || destinationQueued || !recoveryVersionsMatch(fromId, scope, versions)) return
  await saveRecoveryDraft(
    toId,
    draft.content,
    documentKind ?? draft.documentKind,
    newPathHint ?? toId,
    scope,
    draft.baseRevision,
  )
  if (recoveryVersionsMatch(fromId, scope, versions)) await discardRecoveryDraft(fromId, scope)
}

/**
 * One-time migration on startup: migrate any legacy drafts from WebView localStorage
 * into the vault-local Rust recovery journal, verifying each write before clearing.
 */
export async function migrateLegacyRecoveryDrafts(scope?: RecoveryScope): Promise<number> {
  if (typeof window === "undefined" || !isDesktop()) return 0

  const legacyKeys: string[] = []
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i)
      if (k && k.startsWith(PREFIX)) {
        legacyKeys.push(k)
      }
    }
  } catch {
    return 0
  }

  let migrated = 0
  for (const rawKey of legacyKeys) {
    try {
      const encoded = rawKey.slice(PREFIX.length)
      const path = decodeURIComponent(encoded)
      if (path.includes("\u0000")) continue
      // Legacy keys predate RecoveryScope. Never copy a path from another
      // vault into the currently active journal; leave it available for the
      // window that eventually activates its owning vault.
      if (!legacyPathBelongsToScope(path, scope)) continue
      const raw = localStorage.getItem(rawKey)
      if (!raw) continue

      let draft: { content?: unknown; savedAt?: unknown } | null = null
      try {
        draft = JSON.parse(raw)
      } catch {
        localStorage.removeItem(rawKey)
        continue
      }

      if (
        !draft ||
        typeof draft.content !== "string" ||
        typeof draft.savedAt !== "number" ||
        Date.now() - draft.savedAt > MAX_AGE_MS
      ) {
        localStorage.removeItem(rawKey)
        continue
      }

      const kind = path.endsWith(".canvas")
        ? "canvas"
        : path.endsWith(".excalidraw")
          ? "sketch"
          : "markdown"
      await saveRecoveryDraft(path, draft.content, kind, path, scope)

      // Verify the write succeeded before removing from legacy localStorage
      const verified = await readRecoveryDraft(path, scope)
      if (verified && verified.content === draft.content) {
        localStorage.removeItem(rawKey)
        migrated++
      }
    } catch (error) {
      console.warn("Failed to migrate legacy recovery draft:", error)
    }
  }

  return migrated
}
