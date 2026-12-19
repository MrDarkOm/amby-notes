#!/usr/bin/env node
import console from "node:console"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import process from "node:process"
import { fileURLToPath, pathToFileURL } from "node:url"

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url))
const DEFAULT_ROOT = path.resolve(SCRIPT_DIR, "..")
const DEFAULT_OUT_DIR = path.join("src", "components", "workspace", "icons")

function iconName(name) {
  return name
    .replace(/([a-z0-9])([A-Z])/gu, "$1-$2")
    .replace(/([A-Z])([A-Z][a-z])/gu, "$1-$2")
    .toLowerCase()
}

function compareAscii(left, right) {
  if (left < right) return -1
  if (left > right) return 1
  return 0
}

function prettierStringLiteral(value) {
  // Match Prettier's quote choice: use single quotes when the value contains double quotes
  // and no single quotes, otherwise use JSON.stringify (double quotes).
  if (value.includes('"') && !value.includes("'")) {
    const escaped = value.replace(/\\/gu, "\\\\").replace(/\n/gu, "\\n").replace(/\r/gu, "\\r")
    return `'${escaped}'`
  }
  return JSON.stringify(value)
}

export async function generateLucideIconFiles(rootDir = DEFAULT_ROOT) {
  const lucideDir = path.join(rootDir, "node_modules", "lucide-react")
  const lucidePkg = JSON.parse(readFileSync(path.join(lucideDir, "package.json"), "utf8"))
  const lucideVersion = lucidePkg.version
  const mainEntryPath = path.join(lucideDir, "dist", "esm", "lucide-react.mjs")
  const mainSrc = readFileSync(mainEntryPath, "utf8")

  const lucideModule = await import(pathToFileURL(mainEntryPath).href)
  const iconKeys = Object.keys(lucideModule.icons)

  const exportToFile = new Map()
  for (const match of mainSrc.matchAll(/export \{([^}]+)\} from '\.\/icons\/([^.]+)\.mjs';/gu)) {
    const fileBase = match[2]
    for (const part of match[1].split(",")) {
      const exported = part
        .trim()
        .split(/\s+as\s+/u)
        .pop()
      if (exported) exportToFile.set(exported, fileBase)
    }
  }

  const entries = []
  for (const key of iconKeys) {
    const fileBase = exportToFile.get(key)
    if (!fileBase) {
      throw new Error(`unable to locate ESM icon file for lucide-react export "${key}"`)
    }
    const iconFileUrl = pathToFileURL(
      path.join(lucideDir, "dist", "esm", "icons", `${fileBase}.mjs`),
    ).href
    const iconMod = await import(iconFileUrl)
    const data = iconMod.__iconData
    if (!data || !Array.isArray(data.node)) {
      throw new Error(`missing __iconData for lucide-react icon "${key}" (${fileBase}.mjs)`)
    }
    const savedName = iconName(key)
    const strippedNodes = data.node.map(([tag, attrs]) => {
      const rest = {}
      for (const [attrKey, attrValue] of Object.entries(attrs)) {
        if (attrKey !== "key") rest[attrKey] = attrValue
      }
      return [tag, rest]
    })
    const aliases = Array.isArray(data.aliases) ? data.aliases : []
    let payload
    if (aliases.length > 0) {
      payload = [data.name, strippedNodes, aliases]
    } else if (data.name !== savedName) {
      payload = [data.name, strippedNodes]
    } else {
      payload = strippedNodes
    }
    entries.push([savedName, payload])
  }

  entries.sort(([left], [right]) => compareAscii(left, right))
  const names = entries.map(([name]) => name)
  const catalogJson = JSON.stringify(Object.fromEntries(entries))

  const namesSource = [
    `// Generated from lucide-react v${lucideVersion} (${names.length} sorted kebab-case names).`,
    "// Regenerate with: node scripts/generate-lucide-icons.mjs",
    "// Kept separate from component imports so icon recognition stays synchronous without pulling the catalog into startup.",
    "const PACKED_LUCIDE_ICON_NAMES =",
    `  ${prettierStringLiteral(names.join(","))}`,
    "",
    'export const LUCIDE_ICON_NAMES: readonly string[] = PACKED_LUCIDE_ICON_NAMES.split(",")',
    "",
    "export const LUCIDE_ICON_NAME_SET: ReadonlySet<string> = new Set(LUCIDE_ICON_NAMES)",
    "",
  ].join("\n")

  const catalogDataSource = [
    `// Generated from lucide-react v${lucideVersion} (ISC license).`,
    "// Regenerate with: node scripts/generate-lucide-icons.mjs",
    "// Compact JSON payload parsed lazily inside the deferred lucide-catalog chunk.",
    "export const LUCIDE_CATALOG_JSON =",
    `  ${prettierStringLiteral(catalogJson)}`,
    "",
  ].join("\n")

  return {
    version: lucideVersion,
    count: names.length,
    files: {
      "lucide-names.ts": namesSource,
      "lucide-catalog-data.ts": catalogDataSource,
    },
  }
}

export async function syncLucideIconFiles({
  rootDir = DEFAULT_ROOT,
  outDir = path.join(rootDir, DEFAULT_OUT_DIR),
  check = false,
} = {}) {
  const generated = await generateLucideIconFiles(rootDir)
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

async function runCli(args) {
  if (args.includes("--help") || args.includes("-h")) {
    console.log("Usage: node scripts/generate-lucide-icons.mjs [--check]")
    return
  }

  const check = args.includes("--check")
  const unknown = args.filter((arg) => arg !== "--check")
  if (unknown.length > 0) {
    throw new Error(`unknown argument(s): ${unknown.join(" ")}`)
  }

  const result = await syncLucideIconFiles({ check })
  if (check) {
    if (result.stale.length > 0) {
      for (const file of result.stale) {
        console.error(`stale generated file: ${file}`)
      }
      console.error("Run: node scripts/generate-lucide-icons.mjs")
      process.exitCode = 1
      return
    }
    console.log(
      `Lucide icon files are up to date (${result.count} icons, lucide-react v${result.version}).`,
    )
    return
  }

  console.log(
    `Generated ${result.count} Lucide icons from lucide-react v${result.version} (${result.stale.length} file(s) updated).`,
  )
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await runCli(process.argv.slice(2))
  } catch (error) {
    console.error(`generate-lucide-icons: ${error.message}`)
    process.exitCode = 1
  }
}
