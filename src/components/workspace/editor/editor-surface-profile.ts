import * as React from "react"

/**
 * How a person drives the editor: `desktop` (pointer, block handles, bubble toolbar) or `touch`
 * (tap to type; the shell's own chrome replaces the header and the floating controls).
 */
export type EditorSurfaceProfile = "desktop" | "touch"

export const EditorSurfaceProfileContext = React.createContext<EditorSurfaceProfile>("desktop")

export function useEditorSurfaceProfile(): EditorSurfaceProfile {
  return React.useContext(EditorSurfaceProfileContext)
}

/** Whether the Live editor mounts block handles (drag grip, `+`, block menu) and block drag. */
export function blockHandlesEnabled(profile: EditorSurfaceProfile): boolean {
  return profile === "desktop"
}
