#!/usr/bin/env node
import console from "node:console"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import process from "node:process"
import { fileURLToPath } from "node:url"

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url))
const DEFAULT_ROOT = path.resolve(SCRIPT_DIR, "..")
const DEFAULT_MANIFEST = path.join("src", "lib", "emoji", "manifest.json")
const DEFAULT_OUT_DIR = path.join("src", "lib", "emoji")
const OUTPUT_FILENAME = "emoji-lookup-data.ts"

function compareCodeUnits(left, right) {
  if (left < right) return -1
  if (left > right) return 1
  return 0
}

export function deriveNotoFilename(sequence) {
  const parts = []
  for (const char of sequence) {
    const codePoint = char.codePointAt(0)
    if (codePoint !== undefined && codePoint !== 0xfe0f) {
      parts.push(codePoint.toString(16).padStart(4, "0"))
    }
  }
  return `emoji_u${parts.join("_")}.svg`
}

export function generateEmojiLookupFile(rootDir = DEFAULT_ROOT) {
  const manifestPath = path.join(rootDir, DEFAULT_MANIFEST)
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"))
  const entries = Object.entries(manifest.sequences).sort(([left], [right]) =>
    compareCodeUnits(left, right),
  )

  const sequences = []
  const overrides = []
  let maxLength = 0

  for (const [sequence, file] of entries) {
    if (sequence.includes(" ")) {
      throw new Error(
        `emoji sequence contains unexpected space character: ${JSON.stringify(sequence)}`,
      )
    }
    sequences.push(sequence)
    if (sequence.length > maxLength) maxLength = sequence.length
    if (file === null || deriveNotoFilename(sequence) !== file) {
      overrides.push([sequence, file])
    }
  }

  const overrideLines = overrides.map(
    ([sequence, file]) => `  ${JSON.stringify(sequence)}: ${JSON.stringify(file)},`,
  )

  const source = [
    `// Generated offline from src/lib/emoji/manifest.json (${manifest.release}, ${sequences.length} sequences).`,
    "// Regenerate with: node scripts/generate-emoji-lookup.mjs",
    "// Compact lookup table keeping the full manifest.json out of the static startup graph.",
    `export const NOTO_RELEASE = ${JSON.stringify(manifest.release)}`,
    `export const NOTO_ASSET_VERSION = ${JSON.stringify(manifest.assetVersion)}`,
    `export const EMOJI_MAX_SEQUENCE_LENGTH = ${maxLength}`,
    "",
    "const PACKED_EMOJI_SEQUENCES =",
    `  ${JSON.stringify(sequences.join(" "))}`,
    "",
    'export const EMOJI_SEQUENCE_SET: ReadonlySet<string> = new Set(PACKED_EMOJI_SEQUENCES.split(" "))',
    "",
    "export const EMOJI_FILENAME_OVERRIDES: Readonly<Record<string, string | null>> = {",
    ...overrideLines,
    "}",
    "",
  ].join("\n")

  return {
    release: manifest.release,
    count: sequences.length,
    overrideCount: overrides.length,
    files: {
      [OUTPUT_FILENAME]: source,
    },
  }
}

export function syncEmojiLookupFile({
  rootDir = DEFAULT_ROOT,
  outDir = path.join(rootDir, DEFAULT_OUT_DIR),
  check = false,
} = {}) {
  const generated = generateEmojiLookupFile(rootDir)
  const stale = []

  if (!check) {
    mkdirSync(outDir, { recursive: true })
  }

  for (const [filename, expected] of Object.entries(generated.files)) {
    const targetPath = path.join(outDir, filename)
    const current = existsSync(targetPath) ? readFileSync(targetPath, "utf8") : null
    if (current !== expected) {
      stale.push(path.relative(rootDir, targetPath))
      if (!check) {
        writeFileSync(targetPath, expected, "utf8")
      }
    }
  }

  return { ...generated, stale }
}

function runCli(args) {
  if (args.includes("--help") || args.includes("-h")) {
    console.log("Usage: node scripts/generate-emoji-lookup.mjs [--check]")
    return
  }

  const check = args.includes("--check")
  const unknown = args.filter((arg) => arg !== "--check")
  if (unknown.length > 0) {
    throw new Error(`unknown argument(s): ${unknown.join(" ")}`)
  }

  const result = syncEmojiLookupFile({ check })
  if (check) {
    if (result.stale.length > 0) {
      for (const file of result.stale) {
        console.error(`stale generated file: ${file}`)
      }
      console.error("Run: node scripts/generate-emoji-lookup.mjs")
      process.exitCode = 1
      return
    }
    console.log(
      `Emoji lookup data is up to date (${result.count} sequences, ${result.overrideCount} overrides, ${result.release}).`,
    )
    return
  }

  console.log(
    `Generated emoji lookup data (${result.count} sequences, ${result.overrideCount} overrides, ${result.stale.length} file(s) updated).`,
  )
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    runCli(process.argv.slice(2))
  } catch (error) {
    console.error(`generate-emoji-lookup: ${error.message}`)
    process.exitCode = 1
  }
}
