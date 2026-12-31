import * as React from "react"
import { moduleHost } from "@/lib/modules/host/module-host"
import type { PluginNoteEvent } from "@/lib/modules/host/plugin-events"
import { toRelativeVaultPath } from "../workspace-tree-utils"

interface NoteIdentity {
  id: string
  noteId?: string | null
  path: string
}

/** Null for a page that is not a Markdown note. */
function noteEvent(document: NoteIdentity | null, vault: string | null): PluginNoteEvent | null {
  if (!document || !vault || !document.path.toLowerCase().endsWith(".md")) return null
  return {
    noteId: document.noteId ?? document.id,
    path: toRelativeVaultPath(document.path, vault),
  }
}

export function emitPluginNoteSaved(document: NoteIdentity, vault: string | null): void {
  const event = noteEvent(document, vault)
  if (event) moduleHost.pluginEvents.emit("noteSaved", event)
}

export function emitPluginVaultChanged(paths: string[], vault: string): void {
  const unique = [...new Set(paths.map((path) => toRelativeVaultPath(path, vault)))]
  moduleHost.pluginEvents.emit("vaultChanged", { paths: unique })
}

/** Tells plugins which note is in front. A note that only moved is not opened again. */
export function usePluginNoteOpened(document: NoteIdentity | null, vault: string | null): void {
  const event = noteEvent(document, vault)
  const latest = React.useRef(event)
  latest.current = event
  const noteId = event?.noteId
  React.useEffect(() => {
    if (noteId && latest.current) moduleHost.pluginEvents.emit("noteOpened", latest.current)
  }, [noteId, vault])
}
