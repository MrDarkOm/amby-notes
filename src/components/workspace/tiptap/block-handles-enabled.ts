import { isMobileShell } from "@/lib/platform"

/**
 * Whether the Live editor offers block handles (drag grip, `+`, block menu) and block drag-and-drop.
 * A phone edits by tapping and typing; blocks are never selected or moved, so the whole block
 * chrome is not mounted there (not hidden with CSS). Desktop is unchanged.
 */
export function blockHandlesEnabled(): boolean {
  return !isMobileShell()
}
