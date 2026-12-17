import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { describe, expect, it, vi } from "vitest"
import manifest from "./manifest.json"
import provenance from "../../../public/emoji/noto/provenance.json"
import licenses from "./licenses.json"
import { leadingEmoji, pickerEmojiUrl, resolveEmoji } from "./emoji-resolver"
import { loadEmojiPicker } from "./load-picker"
import { notoPickerData } from "./picker-data"

const examples = [
  "👍🏽",
  "👩🏽‍💻",
  "🇫🇮",
  "🇺🇦",
  "1️⃣",
  "🏳️‍🌈",
  "👨‍👩‍👧‍👦",
  "🫱🏿‍🫲🏻",
  "🏴\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}",
]

describe("local Noto emoji", () => {
  it.each(examples)("resolves and extracts the whole %s sequence without changing it", (value) => {
    expect(resolveEmoji(value)).toMatch(/^\/emoji\/noto\/emoji_u.*\.svg\?v=/u)
    expect(leadingEmoji(`${value} Title`)).toBe(value)
    expect(JSON.parse(JSON.stringify({ icon: value })).icon).toBe(value)
  })

  it("distinguishes presentation selectors and never mistakes ordinary text for an icon", () => {
    expect(resolveEmoji("☀️")).not.toBeNull()
    expect(resolveEmoji("☀︎")).toBeNull()
    expect(leadingEmoji("☀︎ Title")).toBe("☀︎")
    for (const text of ["Title", "1 title", "#tag", "→", "✓", "", "amby-icon:star:"]) {
      expect(leadingEmoji(text)).toBeUndefined()
      expect(resolveEmoji(text)).toBeNull()
    }
  })

  it("keeps unknown ZWJ tails together for native fallback", () => {
    const value = "👩🏽‍🚀‍🦄"
    expect(leadingEmoji(`${value} Title`)).toBe(value)
    expect(resolveEmoji(value)).toBeNull()
    expect(leadingEmoji("👩\u200D")).toBe("👩\u200D")
  })

  it("ships a checksum-verified local image for every pinned sequence", () => {
    expect(manifest.unicodeVersion).toBe(provenance.unicodeVersion)
    const files = new Set<string | null>(Object.values(manifest.sequences))
    expect(files.has(null)).toBe(false)
    for (const file of files) {
      const bytes = readFileSync(new URL(`../../../public/emoji/noto/${file}`, import.meta.url))
      const svg = bytes.toString()
      expect(svg).toContain("<svg")
      const viewport = svg.match(/<svg\b[^>]*>/u)?.[0]
      expect(viewport).toMatch(/\bwidth="128"/u)
      expect(viewport).toMatch(/\bheight="128"/u)
      expect(svg).toContain("Optimized with SVGO")
      expect(svg).not.toMatch(/<(?:script|foreignObject|text)\b|<!DOCTYPE|<!ENTITY/u)
      expect(svg).not.toMatch(/(?:href|xlink:href)=["'](?:https?:|\/\/)/u)
      expect(createHash("sha256").update(bytes).digest("hex")).toBe(
        provenance.images[file as keyof typeof provenance.images],
      )
    }
    for (const value of Object.keys(manifest.sequences)) {
      expect(leadingEmoji(`${value} Title`)).toBe(value)
      expect(resolveEmoji(value)).not.toBeNull()
    }
  }, 30_000)

  it("ships matching complete offline license texts", () => {
    for (const { file, text } of licenses) {
      const bytes = readFileSync(new URL(`../../../public/emoji/noto/${file}`, import.meta.url))
      expect(bytes.toString()).toBe(text)
      expect(createHash("sha256").update(bytes).digest("hex")).toBe(
        provenance.licenses[file as keyof typeof provenance.licenses].sha256,
      )
    }
  })

  it("resolves all picker skins locally and preserves old IDs alongside Unicode additions", () => {
    expect(notoPickerData.emojis.grinning.skins[0].native).toBe("😀")
    expect(Object.keys(notoPickerData.emojis).some((id) => id.startsWith("noto-"))).toBe(true)
    for (const emoji of Object.values(notoPickerData.emojis)) {
      for (const skin of emoji.skins) {
        expect(pickerEmojiUrl("google", skin.unified)).toMatch(/^\/emoji\/noto\//u)
      }
    }
    expect(pickerEmojiUrl("google", "not-a-sequence")).toMatch(/^data:image\/svg\+xml,/u)
    expect(pickerEmojiUrl("google", "10ffff")).toMatch(/^data:image\/svg\+xml,/u)
    expect(pickerEmojiUrl("google", "d800")).toMatch(/^data:image\/svg\+xml,/u)
  })

  it("resolves regional flag aliases to their canonical local Noto SVG files", () => {
    const flagAliases: Array<[string, string]> = [
      ["🇧🇻", "emoji_u1f1f3_1f1f4.svg"],
      ["🇨🇵", "emoji_u1f1eb_1f1f7.svg"],
      ["🇩🇬", "emoji_u1f1ee_1f1f4.svg"],
      ["🇪🇦", "emoji_u1f1ea_1f1f8.svg"],
      ["🇭🇲", "emoji_u1f1e6_1f1fa.svg"],
      ["🇲🇫", "emoji_u1f1eb_1f1f7.svg"],
      ["🇸🇯", "emoji_u1f1f3_1f1f4.svg"],
      ["🇺🇲", "emoji_u1f1fa_1f1f8.svg"],
    ]
    for (const [flag, canonicalFile] of flagAliases) {
      expect(resolveEmoji(flag)).toContain(`/emoji/noto/${canonicalFile}?v=`)
      expect(leadingEmoji(`${flag} Region`)).toBe(flag)
    }
  })

  it("loads picker runtime and search vocabulary offline on first open without network", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch")
    try {
      const [ruRuntime, ruLocales] = await loadEmojiPicker("ru")
      expect(typeof ruRuntime.warmEmojiPicker).toBe("function")
      expect(ruLocales).toHaveLength(1)
      expect(ruLocales[0].locale).toBe("ru")
      expect(Object.keys(ruLocales[0].keywords).length).toBeGreaterThan(3000)

      const [, enLocales] = await loadEmojiPicker("en")
      expect(enLocales).toHaveLength(0)
      expect(fetchSpy).not.toHaveBeenCalled()
    } finally {
      fetchSpy.mockRestore()
    }
  })

  it("matches the full manifest.json reference URL for every sequence and rejects unsupported variants", () => {
    const versionSuffix = `?v=${manifest.release}-${manifest.assetVersion}`
    const sequences = manifest.sequences as Record<string, string | null>

    for (const [sequence, file] of Object.entries(sequences)) {
      const expected = file ? `/emoji/noto/${file}${versionSuffix}` : null
      expect(resolveEmoji(sequence), `URL mismatch for ${sequence}`).toBe(expected)
    }

    // Unsupported sequences and non-manifest FE0F variants must still resolve to null.
    for (const unsupported of [
      "😀\uFE0F",
      "👍🏽\uFE0F",
      "👩🏽‍🚀‍🦄",
      "☀︎",
      "1",
      "#",
      "__proto__",
      "constructor",
      "",
    ]) {
      if (!Object.prototype.hasOwnProperty.call(sequences, unsupported)) {
        expect(resolveEmoji(unsupported), `unexpected hit for ${unsupported}`).toBeNull()
      }
    }
  })
})
