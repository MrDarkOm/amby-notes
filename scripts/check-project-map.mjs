import { existsSync, readFileSync, readdirSync } from "node:fs"
import { Buffer } from "node:buffer"
import { execFileSync } from "node:child_process"
import console from "node:console"
import path from "node:path"
import process from "node:process"
import { fileURLToPath, pathToFileURL, URL } from "node:url"
import { parsePromotionPaths, PROMOTION_PATHS_FILE } from "./promotion-paths.mjs"

// Recurring names for vault data, build output, and files shipped outside this branch.
const runtimePaths = new Set([
  ".amby-theme.json",
  ".ambd/records",
  ".obsidian/",
  ".trash/",
  "ai-connections.json",
  "amby-story.json",
  "amby-workshop.json",
  "beta.json",
  "dev.json",
  "dist/",
  "layout.json",
  "main.js",
  "meta.json",
  "modules.json",
  "properties.json",
  "receipt.json",
  "settings.json",
  "stable.json",
  "sync/target/",
  "target/",
  "workspace.json",
])
const sourceExtension = /.+\.(?:ts|tsx|rs|mjs|js|css|md|json|toml)$/
const outsideLine = /\((?:external(?:[ \t][^)]*)?|local archive)\)/
const runtimeMarker = /^\s*\(runtime(?:[ \t][^)]*)?\)/

function existsInRepository(root, directory, token) {
  const target = path.resolve(root, directory, token)
  const relative = path.relative(root, target)
  return (
    relative !== ".." &&
    !relative.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relative) &&
    existsSync(target)
  )
}

function repositoryPath(root, target) {
  return path.relative(root, target).split(path.sep).join("/")
}

export function findStalePaths(root, file, content, trackedByBasename, isOmitted = () => false) {
  const stale = new Set()
  for (const line of content.split("\n")) {
    if (outsideLine.test(line)) continue
    for (const match of line.matchAll(/(?<!`)(`+)([^`\n]+)\1(?!`)/g)) {
      const token = match[2]
      const bare = !token.includes("/")
      if (/[\s<>*]/.test(token) || (bare && !sourceExtension.test(token))) continue
      if (
        runtimePaths.has(token) ||
        token.startsWith(".amby/") ||
        runtimeMarker.test(line.slice(match.index + match[0].length))
      )
        continue
      if (
        existsInRepository(root, path.dirname(file), token) ||
        existsInRepository(root, ".", token)
      )
        continue
      if (
        bare &&
        trackedByBasename.get(token)?.some((entry) => existsInRepository(root, ".", entry))
      )
        continue
      if (
        isOmitted(repositoryPath(root, path.resolve(root, path.dirname(file), token))) ||
        isOmitted(repositoryPath(root, path.resolve(root, token)))
      ) {
        continue
      }
      stale.add(token)
    }
  }
  return stale
}

function checkProjectMap() {
  const root = fileURLToPath(new URL("../", import.meta.url))

  // Main omits the maps and agent guides.
  if (!existsSync(path.join(root, "docs/ai/MAP.md")) && !existsSync(path.join(root, "AGENTS.md"))) {
    console.log("Project navigation: no local maps in this checkout, nothing to check.")
    return
  }
  const skipped = new Set(["node_modules", "target", "dist", ".git"])
  const maps = []
  const errors = []

  function discover(directory) {
    for (const entry of readdirSync(path.join(root, directory), { withFileTypes: true })) {
      const relative = path.posix.join(directory, entry.name)
      if (entry.isDirectory() && !skipped.has(entry.name)) discover(relative)
      if (entry.isFile() && entry.name === "MAP.md") maps.push(relative)
    }
  }

  for (const directory of [
    "src",
    "src-tauri",
    "crates",
    "docs",
    "scripts",
    "tests",
    "site",
    "sync",
  ]) {
    discover(directory)
  }

  const guides = [
    "AGENTS.md",
    "CLAUDE.md",
    "GEMINI.md",
    "docs/ai/agent-context.md",
    "docs/ai/agent-guidelines.md",
  ]
  const trackedFiles = execFileSync("git", ["ls-files", "-z"], {
    cwd: root,
    encoding: "utf8",
  })
    .split("\0")
    .filter(Boolean)
  const { devOnly } = parsePromotionPaths(
    readFileSync(path.join(root, PROMOTION_PATHS_FILE), "utf8"),
  )
  const inDevOnlyGroup = (file) =>
    devOnly.some((entry) => file === entry || file.startsWith(`${entry}/`))
  const devOnlyOmitted =
    !trackedFiles.some(inDevOnlyGroup) &&
    !devOnly.some((entry) => existsSync(path.join(root, entry)))
  const isOmitted = (file) => devOnlyOmitted && inDevOnlyGroup(file)

  const trackedByBasename = new Map()
  for (const file of trackedFiles) {
    const basename = path.posix.basename(file)
    const matches = trackedByBasename.get(basename) ?? []
    matches.push(file)
    trackedByBasename.set(basename, matches)
  }

  const navigationDocuments = new Set([...guides, ...maps])
  const pathDocuments = new Set([
    ...navigationDocuments,
    ...trackedFiles.filter((file) => path.posix.basename(file) === "MAP.md"),
  ])
  const edges = new Map()
  for (const file of pathDocuments) {
    if (!existsSync(path.join(root, file))) {
      errors.push(`${file}: missing navigation document`)
      continue
    }
    // Count checkout-independent content; Windows may expand LF to CRLF.
    const content = readFileSync(path.join(root, file), "utf8").replace(/\r\n/g, "\n")
    for (const token of findStalePaths(root, file, content, trackedByBasename, isOmitted)) {
      errors.push(`${file}: stale path: ${token}`)
    }
    // Keep the existing navigation and size checks scoped to the agent map tree.
    if (!navigationDocuments.has(file)) continue
    const budget = file === "AGENTS.md" ? 6500 : maps.includes(file) ? 12000 : Infinity
    if (Buffer.byteLength(content) > budget)
      errors.push(`${file}: exceeds ${budget}-byte context budget`)
    const imports = [...content.matchAll(/^@(.+)$/gm)].map((match) => match[1].trim())
    if (file === "CLAUDE.md" || file === "GEMINI.md") {
      if (imports.length !== 1 || imports[0] !== "./AGENTS.md")
        errors.push(`${file}: must import only @./AGENTS.md`)
      if (Buffer.byteLength(content) > 500)
        errors.push(`${file}: adapter must stay below 500 bytes`)
    } else if (imports.length) {
      errors.push(`${file}: use ordinary links instead of eager imports`)
    }

    const targets = []
    // Navigation documents use simple inline Markdown links, without titles.
    for (const match of content.matchAll(/\[[^\]\n]+\]\(([^)\n]+)\)/g)) {
      const link = match[1]
      if (/^[a-z][a-z\d+.-]*:/i.test(link) || link.startsWith("#")) continue
      const target = path.resolve(root, path.dirname(file), decodeURIComponent(link.split("#")[0]))
      const relative = repositoryPath(root, target)
      if (relative === ".." || relative.startsWith("../") || path.isAbsolute(relative)) {
        errors.push(`${file}: link escapes repository: ${link}`)
      } else if (!existsSync(target) && !isOmitted(relative)) {
        errors.push(`${file}: broken local link: ${link}`)
      }
      targets.push(relative)
    }
    edges.set(file, targets)
  }

  const reachable = new Set()
  function visit(file) {
    if (reachable.has(file)) return
    reachable.add(file)
    for (const target of edges.get(file) ?? []) visit(target)
  }
  visit("docs/ai/MAP.md")
  for (const file of maps) {
    if (!reachable.has(file)) errors.push(`${file}: not reachable from docs/ai/MAP.md`)
  }

  if (errors.length) {
    console.error(errors.join("\n"))
    process.exitCode = 1
  } else {
    console.log(
      `Project navigation OK: ${pathDocuments.size - guides.length} maps, ${guides.length} entry/guideline documents; paths, links, reachability, imports and size budgets checked.`,
    )
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) checkProjectMap()
