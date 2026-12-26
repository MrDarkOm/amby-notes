import { errorType, logger } from "@/lib/logger"
import { PluginApiError } from "./plugin-error"

export interface PluginNote {
  id: string
  /** From the root of the vault, with `/`. */
  path: string
  title: string
}

export interface PluginNewNote {
  title: string
  /** The text; it may start with YAML properties, without `amby-id`. */
  markdown: string
  /** From the root of the vault, made when it is missing. The root when omitted. */
  folder?: string
}

/**
 * `conflict`: the note changed meanwhile or has text that is not saved; nothing was written.
 * `readOnly`: the person locked the note.
 */
export type PluginNoteEditResult = "saved" | "conflict" | "readOnly"

export interface PluginNotesApi {
  /** Every note of the vault, by path. */
  list: () => Promise<PluginNote[]>
  /** The text without the YAML properties, with what the person has just typed. */
  read: (noteId: string) => Promise<string>
  /** A new note. A note with this name in the folder is refused with `alreadyExists`. */
  create: (note: PluginNewNote) => Promise<PluginNote>
  /**
   * Gives the current text to `change` and saves what it returns. The properties stay as they are,
   * and the text before the edit becomes a version in History.
   */
  edit: (noteId: string, change: (markdown: string) => string) => Promise<PluginNoteEditResult>
}

export interface PluginNewAttachment {
  /** The name for people, with an extension. The file gets a name of its own. */
  name: string
  bytes: Uint8Array | ArrayBuffer
}

export interface PluginAttachment {
  /** From the root of the vault, with `/`. */
  path: string
  /** Puts the file into the note: an image is shown, another file is a link. */
  markdown: string
}

export interface PluginAttachmentsApi {
  /** A file of the vault that is not a note, up to 25 MB. */
  read: (path: string) => Promise<Uint8Array<ArrayBuffer>>
  /** Stores a file for the note, up to 25 MB. Write `markdown` into the note to show it. */
  add: (noteId: string, attachment: PluginNewAttachment) => Promise<PluginAttachment>
}

/** What the workspace does for plugins. It refuses with `PluginApiError`. */
export interface PluginNotesService {
  list: (isCancelled?: () => boolean) => Promise<PluginNote[]>
  read: (noteId: string, isCancelled?: () => boolean) => Promise<string>
  create: (note: Required<PluginNewNote>, isCancelled?: () => boolean) => Promise<PluginNote>
  /** `isCancelled` is asked before IO and right before the write. */
  edit: (
    noteId: string,
    change: (markdown: string) => string,
    isCancelled: () => boolean,
  ) => Promise<PluginNoteEditResult>
  readAttachment: (path: string, isCancelled?: () => boolean) => Promise<Uint8Array<ArrayBuffer>>
  addAttachment: (
    noteId: string,
    name: string,
    bytes: Uint8Array,
    isCancelled?: () => boolean,
  ) => Promise<PluginAttachment>
}

const MAX_NOTE_LENGTH = 10_000_000
const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024

/** The same rule as `names_note` in `plugin_notes.rs`: a note is never added as an attachment. */
function namesNote(name: string): boolean {
  // The whole name too: outside Windows `10:30.md` is one name, and a note.
  return hasNoteExtension(name.split(":", 1)[0]) || hasNoteExtension(name)
}

/** Unicode White_Space and the byte order mark, as in Rust. */
const SPACE = /^[\p{White_Space}\uFEFF]$/u

function hasNoteExtension(name: string): boolean {
  let end = name.length
  while (end > 0 && (name[end - 1] === "." || SPACE.test(name[end - 1]))) end--
  const dot = name.lastIndexOf(".", end - 1)
  if (dot < 0) return false
  let start = dot + 1
  while (start < end && SPACE.test(name[start])) start++
  // Without the `u` flag only ASCII letters match, not the Kelvin sign for `k`.
  return /^(md|markdown)$/i.test(name.slice(start, end))
}

interface PluginNotesGate {
  moduleId: string
  hasVault: boolean
  getService: () => PluginNotesService | null
  /** Aborted when the plugin is turned off or the vault is closed. */
  lifetime: AbortSignal
}

function requireText(value: unknown, name: string): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new PluginApiError("invalidArgument", `${name} must be a text that is not empty`)
  }
  return value
}

function requireMarkdown(value: unknown): string {
  if (typeof value !== "string") {
    throw new PluginApiError("invalidArgument", "The text of a note must be a string")
  }
  if (value.length > MAX_NOTE_LENGTH) {
    throw new PluginApiError("tooLarge", "The text of the note is too long")
  }
  return value
}

export function createPluginNotesApis(gate: PluginNotesGate): {
  notes: PluginNotesApi
  attachments: PluginAttachmentsApi
} {
  const { lifetime } = gate
  const isCancelled = () => lifetime.aborted
  const requireActive = () => {
    if (lifetime.aborted) throw new PluginApiError("cancelled", "The plugin was turned off")
  }
  const run = async <T>(operation: (service: PluginNotesService) => Promise<T>): Promise<T> => {
    requireActive()
    const service = gate.hasVault ? gate.getService() : null
    if (!service) throw new PluginApiError("unavailable", "No vault is open")
    try {
      const result = await operation(service)
      requireActive()
      return result
    } catch (error) {
      if (lifetime.aborted) throw new PluginApiError("cancelled", "The plugin was turned off")
      if (error instanceof PluginApiError) throw error
      logger.warn("module_host.plugin_notes_failed", {
        moduleId: gate.moduleId,
        errorType: errorType(error),
      })
      throw new PluginApiError("failed", "The file could not be read or saved")
    }
  }

  return {
    notes: {
      list: () => run((service) => service.list(isCancelled)),
      read: async (noteId) => {
        const id = requireText(noteId, "The ID of a note")
        return run((service) => service.read(id, isCancelled))
      },
      create: async (note) => {
        const title = requireText(note?.title, "The title of a note")
        const markdown = requireMarkdown(note.markdown)
        const { folder = "" } = note
        if (typeof folder !== "string") {
          throw new PluginApiError("invalidArgument", "The folder must be a string")
        }
        return run((service) => service.create({ title, markdown, folder }, isCancelled))
      },
      edit: async (noteId, change) => {
        const id = requireText(noteId, "The ID of a note")
        if (typeof change !== "function") {
          throw new PluginApiError("invalidArgument", "A note is changed with a function")
        }
        let own: { error: unknown } | null = null
        const checked = (markdown: string) => {
          try {
            return requireMarkdown(change(markdown))
          } catch (error) {
            own = { error }
            throw error
          }
        }
        try {
          return await run((service) => service.edit(id, checked, isCancelled))
        } catch (error) {
          // What the plugin's own function threw is its business, not a failure of the host.
          throw own ? (own as { error: unknown }).error : error
        }
      },
    },
    attachments: {
      read: async (path) => {
        const file = requireText(path, "The path of a file")
        return run((service) => service.readAttachment(file, isCancelled))
      },
      add: async (noteId, attachment) => {
        const id = requireText(noteId, "The ID of a note")
        const name = requireText(attachment?.name, "The name of a file")
        if (namesNote(name)) {
          throw new PluginApiError("invalidArgument", "Create a note with api.notes.create")
        }
        const { bytes } = attachment
        if (!(bytes instanceof Uint8Array) && !(bytes instanceof ArrayBuffer)) {
          throw new PluginApiError(
            "invalidArgument",
            "The file must be a Uint8Array or ArrayBuffer",
          )
        }
        if (bytes.byteLength > MAX_ATTACHMENT_BYTES) {
          throw new PluginApiError("tooLarge", "A file is limited to 25 MB")
        }
        return run((service) => service.addAttachment(id, name, new Uint8Array(bytes), isCancelled))
      },
    },
  }
}
