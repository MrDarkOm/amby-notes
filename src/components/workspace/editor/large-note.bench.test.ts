import { describe, it } from "vitest"
import { inspectMarkdownCompatibility } from "./note-editing-policy"
import {
  docToMarkdown,
  markdownToDoc,
  editorSchema,
  restoreSourceFormatting,
} from "../tiptap/markdown"
import { Fragment, Slice } from "@tiptap/pm/model"
import { composeMarkdown, parseMarkdown } from "../tiptap/markdown-block-source"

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
        rows.push(`Paragraph ${index} with a [^${index}] footnote.`, "")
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

describe.skipIf(!enabled)("large Markdown scale benchmark", () => {
  it("reports open, save and derived-data costs", () => {
    const rows: string[] = []
    for (const blocks of sizes) {
      for (const footnotes of [false, true]) {
        for (const variant of [
          { name: "plain", ending: "lf" as const, bom: false },
          { name: "crlf-bom", ending: "crlf" as const, bom: true },
        ]) {
          const source = makeNote(blocks, footnotes, variant.ending, variant.bom)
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
