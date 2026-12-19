import { describe, expect, it } from "vitest"
import { countWords } from "./word-count"

function legacyCountWords(content: string): number {
  return content
    .split("\n")
    .map((line) => line.replace(/^\s{0,3}#{1,6}\s+/u, ""))
    .join(" ")
    .split(/\s+/)
    .filter(Boolean).length
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const ALPHABET = [
  "a",
  "z",
  "0",
  "#",
  " ",
  "\t",
  "\n",
  "\r",
  "\r\n",
  "\u000b",
  "\u000c",
  "\u00a0",
  "\u2003",
  "\u2028",
  "\u2029",
  "\u3000",
  "\ufeff",
  "!",
  "你",
  "好",
  "🎉",
  "👋🏽",
  "word",
  "###",
]

describe("countWords", () => {
  it("returns 0 for empty and whitespace-only strings", () => {
    expect(countWords("")).toBe(0)
    expect(countWords("   ")).toBe(0)
    expect(countWords("\t\r\n\n  \t")).toBe(0)
    expect(countWords("\u00a0\u2003\u3000\ufeff")).toBe(0)
  })

  it("handles CRLF, tabs, and mixed line endings", () => {
    const cases = [
      "one\r\ntwo\r\nthree",
      "one\ttwo\t\tthree",
      "\r\n# Heading\r\n\r\nbody\ttext\r\n",
      "word1\rword2\nword3",
      "###\r\nword",
    ]
    for (const input of cases) {
      expect(countWords(input)).toBe(legacyCountWords(input))
    }
  })

  it("strips leading heading markers with 0-3 leading spaces only", () => {
    const cases: Array<[string, number]> = [
      ["# Heading", 1],
      ["## Heading two", 2],
      ["###### Six hashes", 2],
      ["   ### Three spaces", 2],
      ["\t\t## Tab indent", 2],
      ["    # Four spaces", 3],
      ["\t\t\t\t# Four tabs", 3],
      ["####### Seven hashes", 3],
      ["#tag", 1],
      ["#", 1],
      ["# ", 0],
      ["  ######   \t", 0],
      ["# one\n## two\n####### three\n#four\n#", 6],
      ["text # not heading", 4],
      ["  \n# after blank\n    ## kept", 4],
    ]
    for (const [input, expected] of cases) {
      expect(countWords(input)).toBe(expected)
      expect(countWords(input)).toBe(legacyCountWords(input))
    }
  })

  it("matches legacy handling of Unicode whitespace, emoji, and CJK", () => {
    const cases = [
      "one\u00a0two\u2003three\u3000four",
      "\u3000\u00a0#\u2003Heading\u3000text",
      "🎉 🚀 🔥",
      "hello👋🏽world",
      "你好 世界",
      "日本語のテスト 🎉 English",
      "\u2003\u2003\u2003#\u2028heading",
      "\u2003\u2003\u2003\u2003#\u2029not",
    ]
    for (const input of cases) {
      expect(countWords(input)).toBe(legacyCountWords(input))
    }
  })

  it("classifies every BMP code unit the same as /\\s/", () => {
    for (let code = 0; code <= 0xffff; code++) {
      const ch = String.fromCharCode(code)
      const sample = `a${ch}b`
      expect(countWords(sample), `code U+${code.toString(16)}`).toBe(legacyCountWords(sample))
    }
  })

  it("matches the legacy expression on 500 seeded random strings", () => {
    const rand = mulberry32(0x5eed1234)
    for (let i = 0; i < 500; i++) {
      const length = Math.floor(rand() * 80)
      let value = ""
      for (let j = 0; j < length; j++) {
        value += ALPHABET[Math.floor(rand() * ALPHABET.length)]
      }
      expect(countWords(value), `seed case ${i}: ${JSON.stringify(value)}`).toBe(
        legacyCountWords(value),
      )
    }
  })
})
