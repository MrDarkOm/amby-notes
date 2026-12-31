import { readdirSync, readFileSync } from "node:fs"
import { resolve } from "node:path"
import type { Node as PMNode } from "@tiptap/pm/model"
import { describe, expect, it } from "vitest"
import {
  hasMixedLineEndings,
  inspectMarkdownCompatibility,
  type MarkdownCompatibility,
} from "../editor/note-editing-policy"
import { composeMarkdown, parseMarkdown, sameDocument } from "./markdown-block-source"
import { roundTripCheck as checkRoundTrip } from "./markdown-compatibility"
import { markdownMeaning } from "./markdown-meaning"
import {
  createSerializerState,
  serializeFragment,
  transformForSerialization,
} from "./markdown-serializer"

/** Pre-fix single-buffer serializer kept as a byte-for-byte oracle. */
function serializeFragmentLegacy(content: PMNode): string {
  const state = createSerializerState()
  state.renderContent(content)
  return state.out
}

function docToNormalizedMarkdownLegacy(doc: PMNode): string {
  return serializeFragmentLegacy(transformForSerialization(doc))
}

function inspectMarkdownCompatibilityLegacy(body: string, source?: string): MarkdownCompatibility {
  if (hasMixedLineEndings(source ?? body) || hasMixedLineEndings(body)) {
    return { ok: false, reason: "mixed_line_endings" }
  }
  const result = checkRoundTrip(body, {
    parse: parseMarkdown,
    serialize: (doc) => composeMarkdown(doc).markdown,
    normalize: docToNormalizedMarkdownLegacy,
    sameDocument,
    meaning: markdownMeaning,
  })
  return result.ok ? { ok: true } : { ok: false, reason: "round_trip_mismatch" }
}

/** Strips optional UTF-8 BOM and YAML frontmatter envelope, matching editor body loading. */
function loadFixtureBody(raw: string): { body: string; isCrlf: boolean } {
  const withoutBom = raw.startsWith("\uFEFF") ? raw.slice(1) : raw
  const stripped = withoutBom.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/u, "")
  const isCrlf = stripped.includes("\r\n") && !/(^|[^\r])\n/u.test(stripped)
  return {
    body: isCrlf ? stripped.replace(/\r\n/g, "\n") : stripped,
    isCrlf,
  }
}

/** Builds `count` plain filler paragraphs of varying lengths with exact total serialized length. */
function makeFillerParagraphs(count: number, totalChars: number): string {
  if (count <= 0 || totalChars <= 0) return ""
  const sepChars = 2 * (count - 1)
  const contentChars = Math.max(count, totalChars - sepChars)
  const base = Math.floor(contentChars / count)
  const paragraphs: string[] = []
  let used = 0
  for (let i = 0; i < count; i++) {
    const remainingCount = count - i
    const remainingChars = contentChars - used
    if (i === count - 1) {
      paragraphs.push("f".repeat(Math.max(1, remainingChars)))
    } else {
      const delta = ((i % 5) - 2) * Math.min(8, Math.floor(base / 4))
      const maxHere = remainingChars - (remainingCount - 1)
      const len = Math.max(1, Math.min(maxHere, base + delta))
      paragraphs.push("f".repeat(len))
      used += len
    }
  }
  return paragraphs.join("\n\n")
}

/** Measures cumulative serialized output length after each top-level child block. */
function measureBlockEndOffsets(content: PMNode): number[] {
  const state = createSerializerState()
  const offsets: number[] = []
  content.forEach((node, _offset, index) => {
    state.render(node, content, index)
    offsets.push(state.out.length)
  })
  return offsets
}

function makeMixedNote(n: number): string {
  return Array.from({ length: n }, (_, i) => {
    switch (i % 8) {
      case 0:
        return `## Heading ${i}`
      case 1:
        return `Paragraph ${i} with **bold**, *italic* and [[Page ${i}|link]].`
      case 2:
        return `- item ${i} a\n- item ${i} b`
      case 3:
        return `| A${i} | B |\n| --- | --- |\n| value | ${i} |`
      case 4:
        return `> [!NOTE] Callout ${i}\n> body ${i}`
      case 5:
        return `\`\`\`ts\nconst value${i} = ${i}\n\`\`\``
      case 6:
        return `1. first ${i}\n2. second ${i}`
      default:
        return `Text ${i} with footnote [^${i}].\n\n[^${i}]: reference ${i}`
    }
  }).join("\n\n")
}

function makeLargeNoteBody(blocks: number, footnotes: boolean): string {
  const rows: string[] = []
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
  return rows.join("\n")
}

describe("serializeFragment chunk flushing", () => {
  const pad = "a".repeat(4090)

  const boundaryCases: Array<{ name: string; target: string; follow: string }> = [
    {
      name: "heading (with trailing hashes)",
      target: "## Boundary heading \\###",
      follow: "Following paragraph after heading.",
    },
    {
      name: "bullet list followed by another bullet list",
      target: "- first item\n- second item",
      follow: "* next list item\n\nFollowing paragraph.",
    },
    {
      name: "ordered list",
      target: "1. one\n2. two",
      follow: "Following paragraph after ordered list.",
    },
    {
      name: "task list",
      target: "- [ ] todo\n- [x] done",
      follow: "- plain bullet after task list",
    },
    {
      name: "table (ends with newline before closeBlock)",
      target: "| Col A | Col B |\n| --- | ---: |\n| 1 | 2 |",
      follow: "Following paragraph after table.",
    },
    {
      name: "code block",
      target: "```ts\nconst boundary = 4096\n```",
      follow: "Following paragraph after code block.",
    },
    {
      name: "hard break paragraph",
      target: "line one\\\nline two",
      follow: "&#32;leading space after hard break block",
    },
    {
      name: "footnote definition",
      target: "Body with [^fn1].\n\n[^fn1]: Footnote text at flush boundary.",
      follow: "Following paragraph after footnote.",
    },
    {
      name: "paragraph ending in bang before link paragraph",
      target: "Watch out!",
      follow: "[linked](https://example.com) and $a + b = c$.",
    },
  ]

  for (const { name, target, follow } of boundaryCases) {
    it(`matches legacy oracle when ${name} crosses the 4096-char flush boundary`, () => {
      const markdown = `${pad}\n\n${target}\n\n${follow}`
      expect(pad.length).toBeLessThanOrEqual(4096)
      expect(`${pad}\n\n${target}`.length).toBeGreaterThan(4096)

      const prepared = transformForSerialization(parseMarkdown(markdown))
      expect(serializeFragment(prepared)).toBe(serializeFragmentLegacy(prepared))
    })
  }

  it("matches legacy oracle across a single multi-flush document hitting all block types", () => {
    const sections = boundaryCases.map(({ target, follow }) => `${pad}\n\n${target}\n\n${follow}`)
    const markdown = sections.join("\n\n")
    const prepared = transformForSerialization(parseMarkdown(markdown))
    expect(serializeFragment(prepared)).toBe(serializeFragmentLegacy(prepared))
  })

  it("matches legacy oracle byte-for-byte on all 8 large variants (2k/4k/8k/16k × mixed and large+fn)", () => {
    for (const gen of [
      (n: number) => makeMixedNote(n),
      (n: number) => makeLargeNoteBody(n, true),
    ]) {
      for (const blocks of [2_000, 4_000, 8_000, 16_000]) {
        const prepared = transformForSerialization(parseMarkdown(gen(blocks)))
        expect(serializeFragment(prepared)).toBe(serializeFragmentLegacy(prepared))
      }
    }
  }, 180_000)

  it("matches legacy oracle and admission decisions across all corpus fixtures at varied flush offsets", () => {
    const repoRoot = resolve(__dirname, "../../../..")
    const fixtureDirs = [
      resolve(repoRoot, "tests/fixtures/compatibility-vault"),
      resolve(__dirname, "fixtures"),
    ]
    const fixtures = fixtureDirs.flatMap((dir) =>
      readdirSync(dir)
        .filter((name) => name.endsWith(".md"))
        .sort()
        .map((name) => ({
          label: `${dir.endsWith("fixtures") ? "tiptap/fixtures" : "compatibility-vault"}/${name}`,
          raw: readFileSync(resolve(dir, name), "utf8"),
        })),
    )
    expect(fixtures.length).toBeGreaterThanOrEqual(14)

    const FLUSH_THRESHOLD = 4096
    let totalCases = 0
    let boundaryCasesChecked = 0

    for (let fIdx = 0; fIdx < fixtures.length; fIdx++) {
      const { label, raw } = fixtures[fIdx]
      const { body, isCrlf } = loadFixtureBody(raw)
      const trimmed = body.trim()
      expect(trimmed.length, label).toBeGreaterThan(0)

      // 1. Repeat body until > 12 KB; test with 0 fillers and with varying 1..40 filler paragraphs.
      const repeats = Math.ceil(12_289 / (trimmed.length + 2))
      const repeatedBody = Array.from({ length: repeats }, () => trimmed).join("\n\n")
      expect(repeatedBody.length, `${label} repeated > 12 KB`).toBeGreaterThan(12_288)

      const fillerCountForRepeat = ((fIdx * 7) % 40) + 1
      const repeatVariants: Array<{ tag: string; docBody: string }> = [
        { tag: `${label} [>12KB, 0 fillers]`, docBody: repeatedBody },
        {
          tag: `${label} [>12KB, ${fillerCountForRepeat} fillers]`,
          docBody: `${makeFillerParagraphs(fillerCountForRepeat, 1000 + fIdx * 137)}\n\n${repeatedBody}`,
        },
      ]

      // 2. Land every top-level block boundary of this fixture directly on a 4096-byte flush.
      const fixturePrepared = transformForSerialization(parseMarkdown(trimmed))
      const blockEnds = measureBlockEndOffsets(fixturePrepared)
      expect(blockEnds.length, `${label} blocks`).toBeGreaterThan(0)

      const boundaryVariants: Array<{ tag: string; docBody: string }> = []
      for (let bIdx = 0; bIdx < blockEnds.length; bIdx++) {
        const blockEnd = blockEnds[bIdx]
        const prevEnd = bIdx === 0 ? -2 : blockEnds[bIdx - 1]
        const fillerCount = ((fIdx * 13 + bIdx * 3) % 40) + 1
        // Place block `bIdx` so `prefix + "\n\n" + block[0..bIdx]` lands at 4097 (> 4096).
        const padTarget = FLUSH_THRESHOLD + 1 - 2 - blockEnd
        const prefix = padTarget > 0 ? makeFillerParagraphs(fillerCount, padTarget) : ""
        expect(prefix.length + 2 + prevEnd, `${label} before block ${bIdx}`).toBeLessThanOrEqual(
          FLUSH_THRESHOLD,
        )
        expect(prefix.length + 2 + blockEnd, `${label} after block ${bIdx}`).toBeGreaterThan(
          FLUSH_THRESHOLD,
        )
        const docBody = prefix
          ? `${prefix}\n\n${trimmed}\n\n${trimmed}`
          : `${trimmed}\n\n${trimmed}`
        boundaryVariants.push({
          tag: `${label} [block ${bIdx}/${blockEnds.length}, ${fillerCount} fillers]`,
          docBody,
        })
        boundaryCasesChecked++
      }

      for (const { tag, docBody } of [...repeatVariants, ...boundaryVariants]) {
        const parsed = parseMarkdown(docBody)
        const prepared = transformForSerialization(parsed)
        const actual = serializeFragment(prepared)
        const expected = serializeFragmentLegacy(prepared)
        expect(actual, `${tag} serializeFragment`).toBe(expected)

        const docSource = isCrlf ? docBody.replace(/\n/g, "\r\n") : docBody
        const actualAdmission = inspectMarkdownCompatibility(docBody, docSource)
        const legacyAdmission = inspectMarkdownCompatibilityLegacy(docBody, docSource)
        expect(actualAdmission, `${tag} admission`).toEqual(legacyAdmission)
        totalCases++
      }
    }

    expect(totalCases).toBe(fixtures.length * 2 + boundaryCasesChecked)
  })
})
