import { getCurrentWindow } from "@tauri-apps/api/window"
import { fromBase64, toBase64 } from "@/lib/base64"
import { errorType, logger } from "@/lib/logger"
import { PluginApiError, type PluginApiErrorCode } from "@/lib/modules/host/plugin-error"
import type {
  PluginNote,
  PluginNoteEditResult,
  PluginNotesService,
} from "@/lib/modules/host/plugin-notes"
import { isRevisionConflict } from "@/lib/operation-errors"
import { readLeftRecoveryDraft, readRecoveryDraft } from "@/lib/recovery-drafts"
import { isTauri, loadActiveVaultData, readNote, writeNote, type TreeItem } from "@/lib/storage"
import type { Result } from "@/lib/storage/ipc-result"
import * as pluginPort from "@/lib/storage/plugin-port"
import { flushAutosaveGeneration, waitForInFlightAutosave } from "../autosave/autosave-lifecycle"
import { enqueueNoteMutation } from "../note-mutation-queue"
import { useNoteNoticesStore } from "../note-notices/use-note-notices-store"
import { recoveryNeedsConfirmation } from "../recovery-restore"
import { flushEditorSerializations, flushNoteText } from "../tiptap/editor-serialization-lifecycle"
import { useDocStore } from "../use-doc-store"
import { useVaultStore } from "../use-vault-store"
import { useViewStateStore } from "../use-view-state-store"
import { adoptWrittenNote, hasOpenNoteEdits } from "../vault/adopt-written-note"
import { toRelativeVaultPath } from "../workspace-tree-utils"

const REFUSALS: Partial<Record<string, [PluginApiErrorCode, string]>> = {
  notFound: ["notFound", "There is no such note or file"],
  alreadyExists: ["alreadyExists", "There is a note with this name already"],
  invalidPath: ["invalidArgument", "The path or the name is not allowed"],
}

/** The text of a refusal may hold paths, so a plugin gets only its kind. */
async function unwrap<T>(call: Promise<Result<T, { code: string; detail: string }>>): Promise<T> {
  const result = await call
  if (result.status === "ok") return result.data
  const { code, detail } = result.error
  if (detail === "attachmentTooLarge") {
    throw new PluginApiError("tooLarge", "A file is limited to 25 MB")
  }
  if (detail === "vaultChanged" || detail === "vaultGenerationConflict") {
    throw new PluginApiError("cancelled", "The plugin was turned off or the vault was closed")
  }
  const refusal = REFUSALS[code]
  if (refusal) throw new PluginApiError(...refusal)
  throw new Error(`plugin storage: ${code}`)
}

function requireDesktop(): void {
  if (!isTauri()) throw new PluginApiError("unavailable", "This needs the Amby app")
}

interface VaultSnapshot {
  vault: string
  generation: number
  backendGeneration: number | null
}

function captureVault(isCancelled: () => boolean = () => false): VaultSnapshot {
  if (isCancelled()) {
    throw new PluginApiError("cancelled", "The plugin was turned off or the vault was closed")
  }
  const { vault, switching, generation, backendGeneration } = useVaultStore.getState()
  // The browser build keeps its notes without opening a vault.
  if (!isTauri()) {
    if (switching) throw new PluginApiError("unavailable", "No vault is open")
    return { vault: vault ?? "", generation, backendGeneration }
  }
  if (!vault || switching || backendGeneration === null) {
    throw new PluginApiError("unavailable", "No vault is open")
  }
  return { vault, generation, backendGeneration }
}

function isSameVault(snapshot: VaultSnapshot): boolean {
  const state = useVaultStore.getState()
  const currentVault = isTauri() ? state.vault : (state.vault ?? "")
  return (
    !state.switching &&
    currentVault === snapshot.vault &&
    state.generation === snapshot.generation &&
    state.backendGeneration === snapshot.backendGeneration
  )
}

function assertSameVault(snapshot: VaultSnapshot, isCancelled: () => boolean): void {
  if (isCancelled() || !isSameVault(snapshot)) {
    throw new PluginApiError("cancelled", "The plugin was turned off or the vault was closed")
  }
}

/** A switch or disable supersedes both success and failure of a pending call. */
async function inVault<T>(
  snapshot: VaultSnapshot,
  isCancelled: () => boolean,
  call: () => Promise<T>,
): Promise<T> {
  assertSameVault(snapshot, isCancelled)
  try {
    return await call()
  } finally {
    assertSameVault(snapshot, isCancelled)
  }
}

async function listForSnapshot(
  snapshot: VaultSnapshot,
  isCancelled: () => boolean,
): Promise<PluginNote[]> {
  return inVault(snapshot, isCancelled, async () => {
    if (isTauri()) return unwrap(pluginPort.pluginListNotes(snapshot.backendGeneration!))
    const notes: PluginNote[] = []
    const walk = (items: TreeItem[]) => {
      for (const item of items) {
        if (item.type === "file") {
          notes.push({
            id: item.id,
            path: toRelativeVaultPath(item.path, snapshot.vault),
            title: item.name,
          })
        }
        walk(item.children ?? [])
      }
    }
    walk((await loadActiveVaultData()).tree)
    return notes.sort((a, b) => (a.path < b.path ? -1 : 1))
  })
}

async function list(isCancelled: () => boolean = () => false): Promise<PluginNote[]> {
  return listForSnapshot(captureVault(isCancelled), isCancelled)
}

/** Reads the file; a note that is not in the vault is told apart from one that cannot be read. */
async function readExisting(snapshot: VaultSnapshot, noteId: string, isCancelled: () => boolean) {
  if (isTauri()) {
    return inVault(snapshot, isCancelled, () =>
      unwrap(pluginPort.pluginReadNote(noteId, snapshot.backendGeneration!)),
    )
  }
  assertSameVault(snapshot, isCancelled)
  try {
    const note = await readNote(snapshot.vault, noteId)
    assertSameVault(snapshot, isCancelled)
    return { ...note, path: useDocStore.getState().openDocs[noteId]?.path ?? noteId }
  } catch (error) {
    assertSameVault(snapshot, isCancelled)
    if (!(await listForSnapshot(snapshot, isCancelled)).some(({ id }) => id === noteId)) {
      throw new PluginApiError("notFound", "There is no such note")
    }
    throw error
  }
}

/** Puts what the person has just typed into the file. False: some of it is still only here. */
async function settleOpenNote(
  noteId: string,
  snapshot: VaultSnapshot,
  isCancelled: () => boolean,
): Promise<boolean> {
  assertSameVault(snapshot, isCancelled)
  if (!useDocStore.getState().openDocs[noteId]) return true
  if (flushNoteText(noteId) && !hasOpenNoteEdits(noteId)) return true
  try {
    await flushAutosaveGeneration(snapshot.generation)
  } catch (error) {
    // The failed save stays queued and is found below.
    logger.warn("plugin_notes.flush_failed", { errorType: errorType(error) })
    // Another note's save can fail first, while the save of this one is still running.
    await waitForInFlightAutosave({
      generation: snapshot.generation,
      kind: "markdown",
      documentId: noteId,
    })
  }
  assertSameVault(snapshot, isCancelled)
  return flushNoteText(noteId) && !hasOpenNoteEdits(noteId)
}

const isDraftOffered = (noteId: string) =>
  Boolean(useNoteNoticesStore.getState().draftOffers[noteId])

/**
 * The person has not decided yet about unsaved text of the note, offered here or only in the journal
 * (the note is closed, or another window left it). Only looks: the draft and its offer stay.
 */
async function hasPendingDraft(
  noteId: string,
  keys: string[],
  diskContent: string,
  snapshot: VaultSnapshot,
  isCancelled: () => boolean,
): Promise<boolean> {
  const scope = { vault: snapshot.vault || null, generation: snapshot.backendGeneration }
  for (const key of keys) {
    if (isDraftOffered(noteId)) return true
    const found = await inVault(snapshot, isCancelled, () => readRecoveryDraft(key, scope))
    if (useNoteNoticesStore.getState().recoveryProblems[key] === "read") return true
    if (!found) continue
    if (recoveryNeedsConfirmation(diskContent, found.content)) return true
    // A matching draft from this window can hide an older one left by a different window.
    const left = await inVault(snapshot, isCancelled, () => readLeftRecoveryDraft(key, scope))
    if (
      useNoteNoticesStore.getState().recoveryProblems[key] === "read" ||
      recoveryNeedsConfirmation(diskContent, left?.content)
    )
      return true
  }
  return isDraftOffered(noteId)
}

async function edit(
  noteId: string,
  change: (markdown: string) => string,
  isCancelled: () => boolean = () => false,
): Promise<PluginNoteEditResult> {
  const snapshot = captureVault(isCancelled)
  const isLocked = () => {
    const { lockedFileIds } = useViewStateStore.getState()
    return lockedFileIds.has(noteId) || lockedFileIds.has(`${noteId}:editor`)
  }
  if (isLocked()) return "readOnly"
  if (isDraftOffered(noteId)) return "conflict"
  // Before the queue: the saves this waits for take their turn in the same queue.
  if (!(await settleOpenNote(noteId, snapshot, isCancelled))) return "conflict"
  return enqueueNoteMutation(snapshot.generation, noteId, async () => {
    assertSameVault(snapshot, isCancelled)
    const note = await readExisting(snapshot, noteId, isCancelled)
    assertSameVault(snapshot, isCancelled)
    // Older entries can be keyed by the indexed file path instead of the ID.
    const keys = note.path && note.path !== noteId ? [noteId, note.path] : [noteId]
    const isDraftPending = () => hasPendingDraft(noteId, keys, note.content, snapshot, isCancelled)
    if (await isDraftPending()) return "conflict"
    assertSameVault(snapshot, isCancelled)
    const next = change(note.content)
    assertSameVault(snapshot, isCancelled)
    // Another window can leave a draft at any time, so the journal is asked again before the write.
    if (await isDraftPending()) return "conflict"
    assertSameVault(snapshot, isCancelled)
    if (next === note.content) return "saved"
    if (isLocked()) return "readOnly"
    // Typed while the file or the journal was being read.
    if (isDraftOffered(noteId) || !flushNoteText(noteId) || hasOpenNoteEdits(noteId))
      return "conflict"
    try {
      await writeNote(
        snapshot.vault,
        noteId,
        next,
        snapshot.backendGeneration,
        note.revision,
        isTauri() ? getCurrentWindow().label : "web",
        undefined,
        // The text before the edit becomes a version even when History is off or has a recent one.
        { rewritesSource: true },
      )
    } catch (error) {
      assertSameVault(snapshot, isCancelled)
      if (isRevisionConflict(error)) return "conflict"
      throw error
    }
    await showSavedNote(snapshot, noteId)
    return "saved"
  })
}

/** The window that wrote a note gets no event about it, so its open editor is told here. */
async function showSavedNote(snapshot: VaultSnapshot, noteId: string): Promise<void> {
  if (!useDocStore.getState().openDocs[noteId]) return
  if (!isSameVault(snapshot)) return
  try {
    const saved = isTauri()
      ? await unwrap(pluginPort.pluginReadNote(noteId, snapshot.backendGeneration!))
      : await readNote(snapshot.vault, noteId)
    if (!isSameVault(snapshot)) return
    flushEditorSerializations()
    adoptWrittenNote(noteId, saved)
  } catch (error) {
    // The edit is on the disk; the open editor finds the new revision at its next save.
    logger.warn("plugin_notes.reload_failed", { errorType: errorType(error) })
  }
}

export const pluginNotesService: PluginNotesService = {
  list,
  read: async (noteId, isCancelled = () => false) => {
    const snapshot = captureVault(isCancelled)
    await settleOpenNote(noteId, snapshot, isCancelled)
    const note = await readExisting(snapshot, noteId, isCancelled)
    assertSameVault(snapshot, isCancelled)
    return note.content
  },
  create: async ({ folder, title, markdown }, isCancelled = () => false) => {
    const snapshot = captureVault(isCancelled)
    requireDesktop()
    return inVault(snapshot, isCancelled, () =>
      unwrap(pluginPort.pluginCreateNote(folder, title, markdown, snapshot.backendGeneration!)),
    )
  },
  edit,
  readAttachment: async (path, isCancelled = () => false) => {
    const snapshot = captureVault(isCancelled)
    requireDesktop()
    const encoded = await inVault(snapshot, isCancelled, () =>
      unwrap(pluginPort.pluginReadAttachment(path, snapshot.backendGeneration!)),
    )
    return fromBase64(encoded)
  },
  addAttachment: async (noteId, name, bytes, isCancelled = () => false) => {
    const snapshot = captureVault(isCancelled)
    requireDesktop()
    return inVault(snapshot, isCancelled, () =>
      unwrap(
        pluginPort.pluginAddAttachment(noteId, name, toBase64(bytes), snapshot.backendGeneration!),
      ),
    )
  },
}
