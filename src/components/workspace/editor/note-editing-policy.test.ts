import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it, vi } from "vitest"
import type { NoteProperties } from "@/lib/storage"
import {
  clearRecentInspections,
  inspectMarkdownCompatibility,
  noteEditingPolicy,
  tooLargeForPhone,
} from "./note-editing-policy"

const properties: NoteProperties = {
  hasFrontmatter: true,
  properties: [],
  customProperties: [],
  parseError: "Invalid YAML",
}

describe("note editing with frontmatter diagnostics", () => {
  it("allows body editing when malformed YAML has a safe body boundary", () => {
    expect(
      noteEditingPolicy({ ...properties, frontmatterStatus: "invalid", bodyReadOnly: false }),
    ).toEqual({
      readOnly: false,
      sourceOnly: false,
      warningKey: "workspace.invalidFrontmatter",
    })
  })

  it("keeps an unterminated envelope editable only as complete source", () => {
    expect(
      noteEditingPolicy({ ...properties, frontmatterStatus: "unterminated", bodyReadOnly: false }),
    ).toEqual({
      readOnly: false,
      sourceOnly: true,
      warningKey: "workspace.unterminatedFrontmatter",
    })
  })

  it("does not unlock duplicate IDs or stale keys after YAML repair", () => {
    for (const frontmatterStatus of ["valid", "invalid", "unterminated"] as const) {
      const result = noteEditingPolicy({ ...properties, frontmatterStatus, bodyReadOnly: true })
      expect(result.readOnly).toBe(true)
      expect(result.warningKey).toBe("workspace.identityReadOnly")
    }
    expect(noteEditingPolicy(properties).readOnly).toBe(true)
  })

  it("leaves ordinary notes editable with no warning", () => {
    expect(noteEditingPolicy()).toEqual({ readOnly: false, sourceOnly: false, warningKey: null })
  })
})

it("does not mislabel closed malformed YAML as unterminated when Markdown is lossy", () => {
  expect(
    noteEditingPolicy(
      { ...properties, frontmatterStatus: "invalid", bodyReadOnly: false },
      { ok: false },
    ).warningKey,
  ).toBe("workspace.invalidFrontmatter")
})

describe("Live Preview admission for text with a space at the end", () => {
  it("keeps a note open in Live Preview after a word and a space are typed", () => {
    // The Creative note "1 Глава" was a single line, "Начало ".
    for (const body of ["Начало ", "Начало \n", "# T\n\nНачало "]) {
      const compatibility = inspectMarkdownCompatibility(body, body)
      expect(compatibility, JSON.stringify(body)).toEqual({ ok: true })
      expect(noteEditingPolicy(undefined, compatibility).sourceOnly).toBe(false)
    }
  })

  it("opens a note with whitespace-only lines left by an earlier editor in Live Preview", () => {
    const body = "Фев\n\nФлдыовдыф\n\n   \n\n  \n\n     "
    const compatibility = inspectMarkdownCompatibility(body, `---\namby-id: x\n---\n${body}`)
    expect(compatibility).toEqual({ ok: true })
    expect(noteEditingPolicy(undefined, compatibility).sourceOnly).toBe(false)
  })

  it("opens a note with footnotes in Live Preview", () => {
    expect(inspectMarkdownCompatibility("Text.[^1]\n\n[^1]: Note.")).toEqual({ ok: true })
    expect(inspectMarkdownCompatibility("Text.^[Inline note.]")).toEqual({ ok: true })
  })

  it("opens a note the editor would write differently in Live Preview", () => {
    expect(inspectMarkdownCompatibility("a \nb", "a \nb")).toEqual({ ok: true })
    expect(inspectMarkdownCompatibility("* * *\n\n1) one\n2) two")).toEqual({ ok: true })
  })

  it("still opens a note whose block cannot be rewritten safely in Source mode", () => {
    const compatibility = inspectMarkdownCompatibility("Read [a][b].\n\n[b]: https://example.com")
    expect(compatibility).toEqual({ ok: false, reason: "round_trip_mismatch" })
    expect(noteEditingPolicy(undefined, compatibility)).toMatchObject({
      sourceOnly: true,
      warningKey: "workspace.losslessSourceOnly",
    })
  })
})

function generatedMixedNote(blocks: number, footnotes: boolean): string {
  const rows: string[] = []
  for (let i = 0; i < blocks; i++) {
    switch (i % 8) {
      case 0:
        rows.push(`## Heading ${i}`)
        break
      case 1:
        rows.push(`Paragraph ${i} with **bold**, *italic* and [[Page ${i}|link]].`)
        break
      case 2:
        rows.push(`- item ${i} a\n- item ${i} b`)
        break
      case 3:
        rows.push(`| A${i} | B |\n| --- | --- |\n| value | ${i} |`)
        break
      case 4:
        rows.push(`> [!NOTE] Callout ${i}\n> body ${i}`)
        break
      case 5:
        rows.push(`\`\`\`ts\nconst value${i} = ${i}\n\`\`\``)
        break
      case 6:
        rows.push(`1. first ${i}\n2. second ${i}`)
        break
      default:
        rows.push(
          footnotes
            ? `Text ${i} with footnote [^${i}].\n\n[^${i}]: reference ${i}`
            : `Text ${i} with footnote [^${i}].`,
        )
    }
  }
  return rows.join("\n\n")
}

describe("admission compatibility guards", () => {
  const fixturesDir = resolve(__dirname, "../tiptap/fixtures")

  it("admits existing Live Preview and Obsidian compatibility fixtures", () => {
    const liveSafe = readFileSync(resolve(fixturesDir, "live-preview-safe.md"), "utf8")
    const obsidianRaw = readFileSync(resolve(fixturesDir, "obsidian-compat.md"), "utf8")
    const obsidianBody = obsidianRaw.replace(/^---\n[\s\S]*?\n---\n/u, "")

    for (const [label, body, source] of [
      ["live-preview-safe", liveSafe, liveSafe],
      ["obsidian-compat", obsidianBody, obsidianRaw],
    ] as const) {
      const compatibility = inspectMarkdownCompatibility(body, source)
      expect(compatibility, label).toEqual({ ok: true })
      expect(noteEditingPolicy(undefined, compatibility), label).toEqual({
        readOnly: false,
        sourceOnly: false,
        warningKey: null,
      })
    }
  })

  it("refuses mixed line endings and link definitions with stable reason codes", () => {
    for (const [label, body, source, reason] of [
      ["mixed CRLF+LF in source", "a\nb\n", "a\r\nb\n", "mixed_line_endings"],
      ["lone CR in body", "a\rb", "a\rb", "mixed_line_endings"],
      [
        "unused link definition",
        "Intro\n\n[ref]: https://example.com",
        undefined,
        "round_trip_mismatch",
      ],
      [
        "reference link",
        "See [x][ref].\n\n[ref]: https://example.com",
        undefined,
        "round_trip_mismatch",
      ],
    ] as const) {
      const compatibility = inspectMarkdownCompatibility(body, source)
      expect(compatibility, label).toEqual({ ok: false, reason })
      expect(noteEditingPolicy(undefined, compatibility), label).toEqual({
        readOnly: false,
        sourceOnly: true,
        warningKey: "workspace.losslessSourceOnly",
      })
    }
  })

  it("preserves admission decisions across large generated mixed variants", () => {
    const plain = generatedMixedNote(400, false)
    const withFootnotes = generatedMixedNote(400, true)
    const crlfBomSource = `\uFEFF---\r\ntitle: Scale\r\n---\r\n${withFootnotes.replace(/\n/g, "\r\n")}`

    expect(inspectMarkdownCompatibility(plain, plain)).toEqual({ ok: true })
    expect(inspectMarkdownCompatibility(withFootnotes, withFootnotes)).toEqual({ ok: true })
    expect(inspectMarkdownCompatibility(withFootnotes, crlfBomSource)).toEqual({ ok: true })
    expect(inspectMarkdownCompatibility(withFootnotes, `${crlfBomSource}\n`)).toEqual({
      ok: false,
      reason: "mixed_line_endings",
    })
    expect(
      inspectMarkdownCompatibility(`${plain}\n\n[ref]: https://example.com`, undefined),
    ).toEqual({
      ok: false,
      reason: "round_trip_mismatch",
    })
  })
})

describe("a failed admission check", () => {
  it("keeps the note in Source and leaves a coded line in the journal", async () => {
    vi.resetModules()
    vi.doMock("../tiptap/markdown", () => ({
      roundTripCheck: () => {
        throw new TypeError("boom: private text")
      },
    }))
    const { logger, errorType } = await import("@/lib/logger")
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => null)
    const policy = await import("./note-editing-policy")
    expect(policy.inspectMarkdownCompatibility("# A\n")).toEqual({
      ok: false,
      reason: "inspection_failed",
    })
    expect(warn).toHaveBeenCalledWith("editor.live_admission_failed", {
      errorType: errorType(new TypeError("x")),
    })
    vi.doUnmock("../tiptap/markdown")
  })
})

describe("a note that the visual editor of a phone cannot hold", () => {
  it("is found by its length or by the number of its lines", () => {
    expect(tooLargeForPhone("a".repeat(1_500_000))).toBe(false)
    expect(tooLargeForPhone("a".repeat(1_500_001))).toBe(true)
    expect(tooLargeForPhone("a\n".repeat(40_000))).toBe(false)
    expect(tooLargeForPhone("a\n".repeat(40_001))).toBe(true)
    expect(tooLargeForPhone("")).toBe(false)
  })

  it("opens as source, stays editable and says why", () => {
    expect(noteEditingPolicy(undefined, { ok: false, reason: "too_large_for_phone" })).toEqual({
      readOnly: false,
      sourceOnly: true,
      warningKey: "workspace.tooLargeForPhone",
    })
  })
})

describe("clearRecentInspections", () => {
  it("drops cached admission results so a vault switch forces fresh inspection", async () => {
    vi.resetModules()
    const roundTripCheck = vi.fn(() => ({ ok: true as const }))
    vi.doMock("../tiptap/markdown", () => ({ roundTripCheck }))
    const policy = await import("./note-editing-policy")
    policy.inspectMarkdownCompatibility("cached body")
    policy.inspectMarkdownCompatibility("cached body")
    expect(roundTripCheck).toHaveBeenCalledTimes(1)
    policy.clearRecentInspections()
    policy.inspectMarkdownCompatibility("cached body")
    expect(roundTripCheck).toHaveBeenCalledTimes(2)
    vi.doUnmock("../tiptap/markdown")
    clearRecentInspections()
  })
})
