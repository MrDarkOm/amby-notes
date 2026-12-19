/**
 * Stable Markdown boundary for editor callers. Parser construction stays lazy
 * in `markdown-parser`, preserving the schema/transclusion import-cycle guard.
 */
import type { Node as PMNode } from "@tiptap/pm/model"
import { composeMarkdown, parseMarkdown, sameDocument } from "./markdown-block-source"
import { roundTripCheck as checkRoundTrip, type RoundTripCheck } from "./markdown-compatibility"
import { markdownMeaning } from "./markdown-meaning"
import { docToNormalizedMarkdown } from "./markdown-serializer"

export { editorSchema } from "./schema"
export { composeMarkdown, type ComposedMarkdown } from "./markdown-block-source"
export {
  restoreSourceFormatting,
  type LiveAdmissionRefusal,
  type RoundTripCheck,
} from "./markdown-compatibility"
export { markdownToSafeReadonlyHtml, type SafeReadonlyHtml } from "./markdown-readonly"
export { docToNormalizedMarkdown } from "./markdown-serializer"

// Admission already parsed the original. Keep one large document in this window,
// keyed by its exact body, and give every editor a private copy of its attributes.
// The compatibility check itself always uses the parser, including for normalized text.
let admitted: { body: string; json: Record<string, unknown> } | undefined

/** Reads Markdown into editor JSON; top-level blocks keep the text they were read from. */
export function markdownToDoc(markdown: string): Record<string, unknown> {
  if (admitted && admitted.body === markdown) return structuredClone(admitted.json)
  return parseMarkdown(markdown).toJSON() as Record<string, unknown>
}

/**
 * Writes the document as Markdown. A block that was not edited is written as the text it
 * was read from; an edited or new block is written in the editor's own form.
 */
export function docToMarkdown(doc: PMNode): string {
  return composeMarkdown(doc).markdown
}

/** Reports whether a Source document may be opened in Live Preview. */
export function roundTripCheck(markdown: string): RoundTripCheck {
  const original = parseMarkdown(markdown)
  const check = checkRoundTrip(markdown, {
    parse: (text) => (text === markdown ? original : parseMarkdown(text)),
    serialize: docToMarkdown,
    normalize: docToNormalizedMarkdown,
    sameDocument,
    meaning: markdownMeaning,
  })
  admitted =
    check.ok &&
    typeof structuredClone === "function" &&
    markdown.length >= 32_768 &&
    markdown.length <= 1_048_576 &&
    original.childCount <= 20_000
      ? { body: markdown, json: original.toJSON() as Record<string, unknown> }
      : undefined
  return check
}
