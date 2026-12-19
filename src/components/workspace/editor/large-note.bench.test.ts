import { describe, expect, it } from "vitest"
import { inspectMarkdownCompatibility } from "./note-editing-policy"
import {
  docToMarkdown,
  markdownToDoc,
  editorSchema,
  restoreSourceFormatting,
} from "../tiptap/markdown"
import { Fragment, Slice } from "@tiptap/pm/model"
import { composeMarkdown, parseMarkdown } from "../tiptap/markdown-block-source"
import { countWords } from "./word-count"

const enabled = process.env.AMBY_SCALE_BENCH === "1"
const sizes = [1_000, 10_000]
const samples = 7
const warmups = 2

function makeNote(blocks: number, footnotes: boolean, ending: "lf" | "crlf" = "lf", bom = false) {
  const rows: string[] = ["---", "title: Scale benchmark", "tags: [scale, editor]", "---", ""]
  for (let index = 0; index < blocks; index++) {
    switch (index % 8) {
      case 0:
        rows.push(`# Heading ${index}`, "")
        break
      case 1:
        rows.push(`Paragraph ${index} with **bold**, *italic* and [[Page ${index}|wiki link]].`, "")
        break
      case 2:
        rows.push(`- item ${index}`, `- item ${index + 1}`, "")
        break
      case 3:
        rows.push(`| A${index} | B |`, "| --- | --- |", `| value | ${index} |`, "")
        break
      case 4:
        rows.push("```ts", `const value${index} = ${index}`, "```", "")
        break
      case 5:
        rows.push(`> [!NOTE] 💡 Callout ${index}`, `> body ${index}`, "")
        break
      case 6:
        rows.push(
          footnotes
            ? `Paragraph ${index} with a [^${index}] footnote.`
            : `Paragraph ${index} without a reference.`,
          "",
        )
        if (footnotes) rows.push(`[^${index}]: Footnote body ${index}.`, "")
        break
      default:
        rows.push(`## Section ${index}`, `Text ${index}.`, "")
    }
  }
  let text = rows.join("\n")
  if (ending === "crlf") text = text.replace(/\n/g, "\r\n")
  return `${bom ? "\uFEFF" : ""}${text}`
}

function median(values: number[]) {
  return [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]
}

function measure(run: (iteration: number) => void) {
  for (let i = 0; i < warmups; i++) run(i)
  const values: number[] = []
  for (let i = 0; i < samples; i++) {
    const start = performance.now()
    run(warmups + i)
    values.push(performance.now() - start)
  }
  return median(values)
}

function legacyCountWords(content: string): number {
  return content
    .split("\n")
    .map((line) => line.replace(/^\s{0,3}#{1,6}\s+/u, ""))
    .join(" ")
    .split(/\s+/)
    .filter(Boolean).length
}

function makeWordCountSample(targetBytes: number): string {
  const chunk = [
    "# Heading line with several words",
    "Paragraph text with **bold**, *italic*, and [[wiki link]] content for word counting.",
    "   ## Indented heading\twith tabs",
    "####### Not a heading #tag #",
    "Unicode\u00a0spaces\u2003and\u3000CJK 你好 世界 🎉",
    "",
  ].join("\n")
  const repeats = Math.ceil(targetBytes / chunk.length)
  return chunk.repeat(repeats).slice(0, targetBytes)
}

function makeFootnoteSaveNote(blocks: number, withFootnote: boolean): string {
  const rows: string[] = []
  for (let index = 0; index < blocks; index++) {
    switch (index % 4) {
      case 0:
        rows.push(`# Heading ${index}`, "")
        break
      case 1:
        rows.push(`Paragraph ${index} with **bold** and *italic* words.`, "")
        break
      case 2:
        rows.push(`- item ${index}`, `- item ${index + 1}`, "")
        break
      default:
        rows.push(`Paragraph ${index} plain body text.`, "")
    }
  }
  if (withFootnote) {
    rows.push("Closing paragraph with a [^endnote] reference.", "")
    rows.push("[^endnote]: Footnote definition body text at the end of the note.", "")
  }
  return rows.join("\n")
}

function editChildAt(doc: ReturnType<typeof editorSchema.nodeFromJSON>, childIndex: number) {
  let pos = 0
  for (let i = 0; i < childIndex; i++) {
    pos += doc.child(i).nodeSize
  }
  const target = doc.child(childIndex)
  let editPos = -1
  let editSize = 0
  let editText = ""
  if (target.isTextblock) {
    editPos = pos + 1
    editSize = target.content.size
    editText = target.textContent
  } else {
    target.descendants((node, relPos) => {
      if (editPos >= 0) return false
      if (node.isTextblock) {
        editPos = pos + 1 + relPos + 1
        editSize = node.content.size
        editText = node.textContent
        return false
      }
      return true
    })
  }
  if (editPos < 0) {
    throw new Error(`No editable textblock in child ${childIndex} (${target.type.name})`)
  }
  return doc.replace(
    editPos,
    editPos + editSize,
    new Slice(Fragment.from(editorSchema.text(`${editText}!`)), 0, 0),
  )
}

function findChildIndex(
  doc: ReturnType<typeof editorSchema.nodeFromJSON>,
  predicate: (text: string, typeName: string) => boolean,
): number {
  for (let i = 0; i < doc.childCount; i++) {
    const child = doc.child(i)
    if (predicate(child.textContent, child.type.name)) return i
  }
  return -1
}

describe.skipIf(!enabled)("large Markdown scale benchmark", () => {
  it("reports word-count legacy vs single-pass costs (8.2)", () => {
    const rows: string[] = []
    for (const targetBytes of [67_000, 670_000, 6_700_000]) {
      const sample = makeWordCountSample(targetBytes)
      const legacyCount = legacyCountWords(sample)
      const fastCount = countWords(sample)
      if (legacyCount !== fastCount) {
        throw new Error(`word count mismatch: legacy=${legacyCount}, fast=${fastCount}`)
      }
      const legacyMs = measure(() => legacyCountWords(sample))
      const fastMs = measure(() => countWords(sample))
      rows.push(
        JSON.stringify({
          bytes: sample.length,
          words: fastCount,
          legacy_ms: Number(legacyMs.toFixed(3)),
          fast_ms: Number(fastMs.toFixed(3)),
          speedup: Number((legacyMs / fastMs).toFixed(2)),
        }),
      )
    }
    console.info(`WORD_COUNT_BENCH\n${rows.join("\n")}`)
  }, 600_000)

  it("round trips exactly 10,000 blocks with and without a distant footnote", () => {
    for (const footnotes of [false, true]) {
      for (const eol of ["\n", "\r\n"]) {
        const envelope =
          (eol === "\n" ? "" : "\uFEFF") + ["---", "custom: preserved", "---", ""].join(eol)
        const blocks = Array.from(
          { length: 10_000 },
          (_, i) => `Paragraph ${i} with **bold** text.`,
        )
        blocks[0] = "# Heading"
        blocks[1] = "<!-- external: keep  spaces -->"
        if (footnotes) {
          blocks[2] = "See [^end]."
          blocks[9999] = "[^end]: A distant definition."
        }
        const body = blocks.join(eol + eol) + eol
        expect(body.includes("[^")).toBe(footnotes)
        const doc = parseMarkdown(body.replace(/\r\n/g, "\n"))
        expect(doc.childCount).toBe(10_000)
        expect(doc.lastChild?.type.name === "footnoteDefinition").toBe(footnotes)
        const edited = editChildAt(doc, 0)
        const save = (node: typeof doc) =>
          envelope + restoreSourceFormatting(composeMarkdown(node).markdown, body)
        expect(save(doc)).toBe(envelope + body)
        expect(save(edited)).toBe(envelope + body.replace("# Heading", "# Heading!"))
        console.info(
          "SAVE_10K",
          JSON.stringify({
            footnotes,
            crlfBom: eol !== "\n",
            unchangedMs: measure(() => save(doc)),
            editedMs: measure(() => save(edited)),
          }),
        )
      }
    }
  }, 120_000)

  it("reports footnote save-path costs (8.4)", () => {
    const rows: string[] = []
    for (const blocks of sizes) {
      const noFootnoteBody = makeFootnoteSaveNote(blocks, false)
      const noFootnoteDoc = editorSchema.nodeFromJSON(markdownToDoc(noFootnoteBody))
      const midParaNoFn = findChildIndex(
        noFootnoteDoc,
        (text, type) => type === "paragraph" && text.startsWith("Paragraph 1 "),
      )
      const editedNoFn = editChildAt(noFootnoteDoc, midParaNoFn)

      const withFootnoteBody = makeFootnoteSaveNote(blocks, true)
      const withFootnoteDoc = editorSchema.nodeFromJSON(markdownToDoc(withFootnoteBody))
      const farParaIdx = findChildIndex(
        withFootnoteDoc,
        (text, type) => type === "paragraph" && text.startsWith("Paragraph 1 "),
      )
      const footnoteDefIdx = findChildIndex(
        withFootnoteDoc,
        (_text, type) => type === "footnoteDefinition",
      )
      const editedFarPara = editChildAt(withFootnoteDoc, farParaIdx)
      const editedFnDef = footnoteDefIdx >= 0 ? editChildAt(withFootnoteDoc, footnoteDefIdx) : null

      rows.push(
        JSON.stringify({
          blocks,
          bytes_no_fn: noFootnoteBody.length,
          bytes_with_fn: withFootnoteBody.length,
          has_footnote_def_block: footnoteDefIdx >= 0,
          no_fn_edit_para_ms: Number(measure(() => composeMarkdown(editedNoFn)).toFixed(3)),
          fn_edit_far_para_ms: Number(measure(() => composeMarkdown(editedFarPara)).toFixed(3)),
          fn_edit_def_ms: editedFnDef
            ? Number(measure(() => composeMarkdown(editedFnDef)).toFixed(3))
            : null,
        }),
      )
    }
    console.info(`FOOTNOTE_SAVE_BENCH\n${rows.join("\n")}`)
  }, 600_000)

  it("reports open, save and derived-data costs", () => {
    const rows: string[] = []
    for (const blocks of sizes) {
      for (const footnotes of [false, true]) {
        for (const variant of [
          { name: "plain", ending: "lf" as const, bom: false },
          { name: "crlf-bom", ending: "crlf" as const, bom: true },
        ]) {
          const source = makeNote(blocks, footnotes, variant.ending, variant.bom)
          expect(source.includes("[^")).toBe(footnotes)
          const bodyWithEnvelope = source.replace(
            /^\uFEFF?---\r?\ntitle: Scale benchmark\r?\ntags: \[scale, editor\]\r?\n---\r?\n/u,
            "",
          )
          const envelope = source.slice(0, source.length - bodyWithEnvelope.length)
          const body = bodyWithEnvelope.replace(/\r\n/g, "\n")
          const parsed = editorSchema.nodeFromJSON(markdownToDoc(body))
          const first = inspectMarkdownCompatibility(body, source)
          const unchanged =
            envelope + restoreSourceFormatting(composeMarkdown(parsed).markdown, bodyWithEnvelope)
          const firstBlock = parsed.child(0)
          const edited = parsed.replace(
            1,
            1 + firstBlock.content.size,
            new Slice(Fragment.from(editorSchema.text(`${firstBlock.textContent}!`)), 0, 0),
          )
          const timings = {
            admission_ms: measure((iteration) =>
              inspectMarkdownCompatibility(`${body}\n<!-- bench ${iteration} -->`, source),
            ),
            parse_ms: measure(() => parseMarkdown(body).toJSON()),
            serialize_unchanged_ms: measure(() => composeMarkdown(parsed)),
            serialize_edited_ms: measure(() => composeMarkdown(edited)),
            derived_ms: measure(() => {
              const wordCount = body.trim() ? body.trim().split(/\s+/u).length : 0
              let headingCount = 0
              parsed.descendants((node) => {
                if (node.type.name === "heading") headingCount++
              })
              return wordCount + headingCount
            }),
            open_ms: measure((iteration) => {
              const opened = `${body}\n<!-- open ${iteration} -->`
              inspectMarkdownCompatibility(opened, source)
              markdownToDoc(opened)
            }),
            repeat_open_ms: measure(() => {
              inspectMarkdownCompatibility(body, source)
              markdownToDoc(body)
            }),
          }
          // Warm the four-entry admission cache with a unique value, then measure an actual hit.
          inspectMarkdownCompatibility(body, source)
          const repeatHitMs = measure(() => inspectMarkdownCompatibility(body, source))
          rows.push(
            JSON.stringify({
              blocks,
              footnotes,
              variant: variant.name,
              bytes: source.length,
              admission: first,
              unchangedIdentical: unchanged === source,
              repeatAdmissionHit_ms: repeatHitMs,
              ...timings,
            }),
          )
          // Keep the serializer live in the measured test and catch accidental API drift.
          docToMarkdown(parsed)
        }
      }
    }
    console.info(`B4_EDITOR_BENCH\n${rows.join("\n")}`)
  }, 600_000)
})
