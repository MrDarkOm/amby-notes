import { PluginApiError } from "./plugin-error"

export type InsertTextResult = "inserted" | "readOnly" | "targetGone"

/** A place in an open note. It moves with the text around it while the person keeps typing. */
export interface EditorTarget {
  readonly noteId: string
  /**
   * Puts plain text there, as one undo step, and moves the place behind it. `targetGone`: the note
   * was closed, its view was switched, or the text around the place was deleted.
   */
  insertText: (text: string) => InsertTextResult
  /** Stop following the place. */
  release: () => void
}

export interface PluginEditorApi {
  /**
   * The cursor of the note editor the person used last (permission `editor.insert`). Null when no
   * note is open for editing.
   */
  captureTarget: () => EditorTarget | null
}

/** What a mounted note editor offers the host. */
export interface EditorInsertPort {
  capture: () => EditorTarget | null
}

const MAX_INSERT_LENGTH = 1_000_000

/** Which mounted note editor was used last. Editors report themselves; plugins only see targets. */
export class EditorTargetRegistry {
  private ports = new Set<EditorInsertPort>()
  private lastUsed: EditorInsertPort | null = null

  register(port: EditorInsertPort): { used: () => void; unregister: () => void } {
    this.ports.add(port)
    return {
      used: () => {
        if (this.ports.has(port)) this.lastUsed = port
      },
      unregister: () => {
        this.ports.delete(port)
        if (this.lastUsed === port) this.lastUsed = null
      },
    }
  }

  capture(): EditorTarget | null {
    return this.lastUsed?.capture() ?? null
  }
}

export const editorTargets = new EditorTargetRegistry()

interface PluginEditorGate {
  requirePermission: () => void
  /** Aborted when the plugin is turned off. */
  lifetime: AbortSignal
}

export function createPluginEditorApi(gate: PluginEditorGate): PluginEditorApi {
  return {
    captureTarget: () => {
      gate.requirePermission()
      if (gate.lifetime.aborted) return null
      const target = editorTargets.capture()
      if (!target) return null
      let released = false
      const release = () => {
        if (released) return
        released = true
        gate.lifetime.removeEventListener("abort", release)
        target.release()
      }
      gate.lifetime.addEventListener("abort", release, { once: true })
      return {
        noteId: target.noteId,
        release,
        insertText: (text) => {
          if (released) return "targetGone"
          if (typeof text !== "string") {
            throw new PluginApiError("invalidArgument", "insertText expects a string")
          }
          if (text.length > MAX_INSERT_LENGTH) {
            throw new PluginApiError("tooLarge", "The text is too long to insert at once")
          }
          const plain = text.replace(/\r\n?/g, "\n").split("\0").join("")
          const result = plain ? target.insertText(plain) : "inserted"
          if (result === "targetGone") release()
          return result
        },
      }
    },
  }
}
