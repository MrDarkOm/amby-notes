import type { NoteProperties } from "@/lib/storage"
import { errorType, logger } from "@/lib/logger"
import { roundTripCheck } from "../tiptap/markdown"

type MarkdownCompatibilityReason =
  "round_trip_mismatch" | "mixed_line_endings" | "inspection_failed" | "too_large_for_phone"

export interface MarkdownCompatibility {
  ok: boolean
  reason?: MarkdownCompatibilityReason
}

/**
 * The visual editor builds every paragraph of a note. About 65,000 lines (5 MB) took all the memory
 * of a phone with 2.5 GB, and the note was opened again at every start; 28,000 lines (2 MB) opened
 * in 5 s. Source draws only what is on the screen.
 */
const PHONE_MAX_CHARS = 1_500_000
const PHONE_MAX_LINES = 40_000

export function tooLargeForPhone(body: string): boolean {
  if (body.length > PHONE_MAX_CHARS) return true
  let lines = 0
  for (let at = body.indexOf("\n"); at !== -1; at = body.indexOf("\n", at + 1)) {
    if (++lines > PHONE_MAX_LINES) return true
  }
  return false
}

export function hasMixedLineEndings(source: string): boolean {
  const hasCrLf = /\r\n/u.test(source)
  const hasLoneLf = /(^|[^\r])\n/u.test(source)
  const hasLoneCr = /\r(?!\n)/u.test(source)
  return hasLoneCr || (hasCrLf && hasLoneLf)
}

/**
 * Check the editor body at the Live Preview boundary.
 *
 * The backend gives the editor a body-only value and keeps the complete source
 * separately. The body is what Tiptap parses; the source is also inspected for
 * mixed line endings because normal notes deliberately normalise CRLF to LF at
 * the renderer boundary while preserving the original bytes on disk.
 */
export function inspectMarkdownCompatibility(body: string, source?: string): MarkdownCompatibility {
  const known = recentInspections.find((entry) => entry.body === body && entry.source === source)
  if (known) return known.result
  const result = inspect(body, source)
  recentInspections.unshift({ body, source, result })
  recentInspections.length = Math.min(recentInspections.length, 4)
  return result
}

// The check reads the whole note several times, and one load asks for the same text more
// than once (the note as loaded, a remount of its editor). The answer depends on the text
// alone, so the last few are kept.
const recentInspections: Array<{
  body: string
  source: string | undefined
  result: MarkdownCompatibility
}> = []

/** Drops cached admission results so a vault switch releases previous-vault note text. */
export function clearRecentInspections(): void {
  recentInspections.length = 0
}

function inspect(body: string, source?: string): MarkdownCompatibility {
  if (hasMixedLineEndings(source ?? body) || hasMixedLineEndings(body)) {
    return { ok: false, reason: "mixed_line_endings" }
  }
  try {
    const result = roundTripCheck(body)
    return result.ok ? { ok: true } : { ok: false, reason: "round_trip_mismatch" }
  } catch (err) {
    // The note stays in Source; the journal gets the code, never the text of the note.
    logger.warn("editor.live_admission_failed", { errorType: errorType(err) })
    return { ok: false, reason: "inspection_failed" }
  }
}

export function noteEditingPolicy(
  properties?: NoteProperties,
  compatibility?: MarkdownCompatibility,
) {
  // Older/browser payloads may not yet distinguish YAML errors from ID conflicts.
  const readOnly = properties?.bodyReadOnly ?? Boolean(properties?.parseError)
  const sourceOnly = properties?.frontmatterStatus === "unterminated" || compatibility?.ok === false
  const warningKey = !properties?.parseError
    ? compatibility?.ok === false
      ? compatibility.reason === "too_large_for_phone"
        ? "workspace.tooLargeForPhone"
        : "workspace.losslessSourceOnly"
      : null
    : readOnly
      ? "workspace.identityReadOnly"
      : properties.frontmatterStatus === "unterminated"
        ? "workspace.unterminatedFrontmatter"
        : "workspace.invalidFrontmatter"
  return { readOnly, sourceOnly, warningKey }
}
