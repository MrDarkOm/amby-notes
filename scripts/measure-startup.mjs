#!/usr/bin/env node
import console from "node:console"
import { existsSync, readFileSync, statSync } from "node:fs"
import path from "node:path"
import process from "node:process"
import { fileURLToPath } from "node:url"

const JS_EXTENSIONS = new Set([".js", ".mjs", ".cjs"])

function manifestEntry(manifest, key, relationship) {
  const entry = manifest[key]
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
    if (relationship) {
      throw new Error(`missing manifest entry "${key}" referenced by ${relationship}`)
    }
    throw new Error(`manifest entry "${key}" is missing`)
  }
  return entry
}

function references(entry, field, sourceKey) {
  const values = entry[field] ?? []
  if (!Array.isArray(values) || values.some((value) => typeof value !== "string")) {
    throw new Error(`manifest field "${field}" for "${sourceKey}" must be an array of strings`)
  }
  return values
}

function addOutputFiles(entry, jsFiles, cssFiles) {
  if (typeof entry.file === "string") {
    const extension = path.extname(entry.file).toLowerCase()
    if (JS_EXTENSIONS.has(extension)) jsFiles.add(entry.file)
    if (extension === ".css") cssFiles.add(entry.file)
  }
  for (const file of references(entry, "css", "output")) cssFiles.add(file)
}

function sortedMetrics(files, distDir) {
  const root = path.resolve(distDir)
  const sortedFiles = [...files].sort()
  let bytes = 0
  for (const file of sortedFiles) {
    if (typeof file !== "string" || file.length === 0) {
      throw new Error("manifest contains an empty output file path")
    }
    const outputPath = path.resolve(root, file)
    const fromRoot = path.relative(root, outputPath)
    if (fromRoot === ".." || fromRoot.startsWith(`..${path.sep}`) || path.isAbsolute(fromRoot)) {
      throw new Error(`manifest output file escapes the dist directory: "${file}"`)
    }
    if (!existsSync(outputPath) || !statSync(outputPath).isFile()) {
      throw new Error(`missing emitted asset "${file}"`)
    }
    bytes += statSync(outputPath).size
  }
  return { files: sortedFiles, count: sortedFiles.length, bytes }
}

/** Analyze only output reachable from the manifest's `index.html` entry. */
export function analyzeManifest(manifest, distDir, entryKey = "index.html") {
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    throw new Error("manifest must be a JSON object")
  }

  const staticKeys = new Set()
  const dynamicKeys = new Set()
  const staticJsFiles = new Set()
  const dynamicJsFiles = new Set()
  const staticCssFiles = new Set()
  const dynamicCssFiles = new Set()

  function visitStatic(key, parent) {
    const relation = parent ? `static import from "${parent}"` : undefined
    const entry = manifestEntry(manifest, key, relation)
    if (staticKeys.has(key)) return
    staticKeys.add(key)
    addOutputFiles(entry, staticJsFiles, staticCssFiles)
    for (const child of references(entry, "imports", key)) visitStatic(child, key)
  }

  visitStatic(entryKey)

  function visitDynamic(key, parent, field) {
    const relation = `${field === "imports" ? "static" : "dynamic"} import from "${parent}"`
    const entry = manifestEntry(manifest, key, relation)
    if (staticKeys.has(key) || dynamicKeys.has(key)) return
    dynamicKeys.add(key)
    addOutputFiles(entry, dynamicJsFiles, dynamicCssFiles)
    for (const child of references(entry, "imports", key)) {
      visitDynamic(child, key, "imports")
    }
    for (const child of references(entry, "dynamicImports", key)) {
      visitDynamic(child, key, "dynamicImports")
    }
  }

  for (const key of staticKeys) {
    const entry = manifestEntry(manifest, key, `static graph from "${entryKey}"`)
    for (const child of references(entry, "dynamicImports", key)) {
      visitDynamic(child, key, "dynamicImports")
    }
  }

  const dynamicOnlyJsFiles = new Set([...dynamicJsFiles].filter((file) => !staticJsFiles.has(file)))
  const dynamicOnlyCssFiles = new Set(
    [...dynamicCssFiles].filter((file) => !staticCssFiles.has(file)),
  )

  return {
    entryKey,
    staticJs: sortedMetrics(staticJsFiles, distDir),
    dynamicOnlyJs: sortedMetrics(dynamicOnlyJsFiles, distDir),
    staticCss: sortedMetrics(staticCssFiles, distDir),
    dynamicOnlyCss: sortedMetrics(dynamicOnlyCssFiles, distDir),
  }
}

function formatMetric(label, metric) {
  const noun = metric.count === 1 ? "file" : "files"
  return `${label}: ${metric.count} ${noun}, ${metric.bytes} bytes`
}

function runCli(args) {
  if (args.includes("--help") || args.includes("-h")) {
    console.log("Usage: node scripts/measure-startup.mjs [dist-directory]")
    return
  }
  if (args.length > 1) throw new Error("provide at most one dist directory")

  const distDir = path.resolve(args[0] ?? "dist")
  const indexHtml = path.join(distDir, "index.html")
  const manifestPath = path.join(distDir, ".vite", "manifest.json")
  if (!existsSync(indexHtml)) throw new Error(`missing built index "${indexHtml}"`)
  let manifest
  try {
    manifest = JSON.parse(readFileSync(manifestPath, "utf8"))
  } catch (error) {
    throw new Error(`unable to read manifest "${manifestPath}": ${error.message}`, { cause: error })
  }

  const result = analyzeManifest(manifest, distDir)
  console.log(`Entry: ${result.entryKey}`)
  console.log(formatMetric("Static JS", result.staticJs))
  console.log(formatMetric("Dynamic-only JS", result.dynamicOnlyJs))
  console.log(formatMetric("Static CSS", result.staticCss))
  console.log(formatMetric("Dynamic-only CSS", result.dynamicOnlyCss))
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    runCli(process.argv.slice(2))
  } catch (error) {
    console.error(`measure-startup: ${error.message}`)
    process.exitCode = 1
  }
}
