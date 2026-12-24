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
import { isTauri, loadActiveVaultData, readNote, writeNote, type TreeItem } from "@/lib/storage"
import type { Result } from "@/lib/storage/ipc-result"
import * as pluginPort from "@/lib/storage/plugin-port"
import { flushAutosaveGeneration } from "../autosave/autosave-lifecycle"
import { enqueueNoteMutation } from "../note-mutation-queue"
import { flushEditorSerializations } from "../tiptap/editor-serialization-lifecycle"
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
  const refusal = REFUSALS[code]
  if (refusal) throw new PluginApiError(...refusal)
  throw new Error(`plugin storage: ${code}`)
}

function requireDesktop(): void {
  if (!isTauri()) throw new PluginApiError("unavailable", "This needs the Amby app")
}

function requireVault(): string {
  const { vault, switching } = useVaultStore.getState()
  // The browser build keeps its notes without opening a vault.
  if (!isTauri()) return vault ?? ""
  if (!vault || switching) throw new PluginApiError("unavailable", "No vault is open")
  return vault
}

async function list(): Promise<PluginNote[]> {
  const vault = requireVault()
  if (isTauri()) return unwrap(pluginPort.pluginListNotes())
  const notes: PluginNote[] = []
  const walk = (items: TreeItem[]) => {
    for (const item of items) {
      if (item.type === "file") {
        notes.push({ id: item.id, path: toRelativeVaultPath(item.path, vault), title: item.name })
      }
      walk(item.children ?? [])
    }
  }
  walk((await loadActiveVaultData()).tree)
  return notes.sort((a, b) => (a.path < b.path ? -1 : 1))
}

/** Reads the file; a note that is not in the vault is told apart from one that cannot be read. */
async function readExisting(vault: string, noteId: string) {
  try {
    return await readNote(vault, noteId)
  } catch (error) {
    if (!(await list()).some(({ id }) => id === noteId)) {
      throw new PluginApiError("notFound", "There is no such note")
    }
    throw error
  }
}

/** Puts what the person has just typed into the file. False: some of it is still only here. */
async function settleOpenNote(noteId: string): Promise<boolean> {
  if (!useDocStore.getState().openDocs[noteId]) return true
  const written = flushEditorSerializations()
  if (written && !hasOpenNoteEdits(noteId)) return true
  try {
    await flushAutosaveGeneration(useVaultStore.getState().generation)
  } catch (error) {
    // The failed save stays queued and is found below.
    logger.warn("plugin_notes.flush_failed", { errorType: errorType(error) })
  }
  return flushEditorSerializations() && !hasOpenNoteEdits(noteId)
}

async function edit(
  noteId: string,
  change: (markdown: string) => string,
  isCancelled: () => boolean,
): Promise<PluginNoteEditResult> {
  const vault = requireVault()
  const { generation, backendGeneration } = useVaultStore.getState()
  const isLocked = () => {
    const { lockedFileIds } = useViewStateStore.getState()
    return lockedFileIds.has(noteId) || lockedFileIds.has(`${noteId}:editor`)
  }
  if (isLocked()) return "readOnly"
  // Before the queue: the saves this waits for take their turn in the same queue.
  if (!(await settleOpenNote(noteId))) return "conflict"
  return enqueueNoteMutation(generation, noteId, async () => {
    const requireSameVault = () => {
      if (isCancelled() || useVaultStore.getState().generation !== generation) {
        throw new PluginApiError("cancelled", "The plugin was turned off or the vault was closed")
      }
    }
    requireSameVault()
    const note = await readExisting(vault, noteId)
    requireSameVault()
    const next = change(note.content)
    if (next === note.content) return "saved"
    if (isLocked()) return "readOnly"
    // Typed while the file was being read.
    if (!flushEditorSerializations() || hasOpenNoteEdits(noteId)) return "conflict"
    try {
      await writeNote(
        vault,
        noteId,
        next,
        backendGeneration,
        note.revision,
        isTauri() ? getCurrentWindow().label : "web",
        undefined,
        // The text before the edit becomes a version even when History is off or has a recent one.
        { rewritesSource: true },
      )
    } catch (error) {
      if (isRevisionConflict(error)) return "conflict"
      throw error
    }
    await showSavedNote(vault, generation, noteId)
    return "saved"
  })
}

/** The window that wrote a note gets no event about it, so its open editor is told here. */
async function showSavedNote(vault: string, generation: number, noteId: string): Promise<void> {
  if (!useDocStore.getState().openDocs[noteId]) return
  try {
    const saved = await readNote(vault, noteId)
    if (useVaultStore.getState().generation !== generation) return
    flushEditorSerializations()
    adoptWrittenNote(noteId, saved)
  } catch (error) {
    // The edit is on the disk; the open editor finds the new revision at its next save.
    logger.warn("plugin_notes.reload_failed", { errorType: errorType(error) })
  }
}

export const pluginNotesService: PluginNotesService = {
  list,
  read: async (noteId) => {
    const vault = requireVault()
    await settleOpenNote(noteId)
    return (await readExisting(vault, noteId)).content
  },
  create: async ({ folder, title, markdown }) => {
    requireVault()
    requireDesktop()
    return unwrap(pluginPort.pluginCreateNote(folder, title, markdown))
  },
  edit,
  readAttachment: async (path) => {
    requireVault()
    requireDesktop()
    return fromBase64(await unwrap(pluginPort.pluginReadAttachment(path)))
  },
  addAttachment: async (noteId, name, bytes) => {
    requireVault()
    requireDesktop()
    return unwrap(pluginPort.pluginAddAttachment(noteId, name, toBase64(bytes)))
  },
}
