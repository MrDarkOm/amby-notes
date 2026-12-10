#!/usr/bin/env node
import console from "node:console"
import { existsSync, watch } from "node:fs"
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import process from "node:process"
import { clearTimeout, setTimeout } from "node:timers"
import react from "@vitejs/plugin-react"
import { build, normalizePath } from "vite"
import { buildTailwindUtilities } from "./build-tailwind.mjs"
import { sharedModuleImports } from "./shared-module-imports.mjs"

const root = process.cwd()
const src = path.join(root, "src")
const output = path.join(root, "dist")

async function publishFile(name, content) {
  const target = path.join(output, name)
  const temporary = path.join(output, `.${name}.${process.pid}.tmp`)
  try {
    await writeFile(temporary, content, "utf8")
    await rename(temporary, target)
  } finally {
    await rm(temporary, { force: true })
  }
}

async function buildPlugin() {
  const entry = ["index.tsx", "index.ts", "index.jsx", "index.js"]
    .map((file) => path.join(src, file))
    .find(existsSync)
  if (!entry) throw new Error("Export your plugin from src/index.tsx, .ts, .jsx or .js.")

  const sourceManifest = JSON.parse(await readFile(path.join(root, "manifest.json"), "utf8"))
  if (sourceManifest.kind !== undefined && sourceManifest.kind !== "community") {
    throw new Error('Developer mode requires a manifest with kind "community".')
  }
  delete sourceManifest.checksums
  delete sourceManifest.signature
  const manifest = {
    ...sourceManifest,
    formatVersion: 1,
    kind: "community",
    entry: "index.js",
    style: "styles.css",
  }
  const content = [`${normalizePath(src)}/**/*.{js,jsx,ts,tsx,html}`]
  const themePath = path.join(src, "theme.css")
  const themeCss = existsSync(themePath) ? await readFile(themePath, "utf8") : undefined
  const utilities = await buildTailwindUtilities({ pluginId: manifest.id, content, themeCss })
  const includeStyles = existsSync(path.join(src, "styles.css"))
  const result = await build({
    configFile: false,
    root,
    logLevel: "warn",
    plugins: [
      react(),
      sharedModuleImports(),
      {
        name: "amby-plugin-styles",
        enforce: "pre",
        transform(code, id) {
          if (includeStyles && id === normalizePath(entry)) {
            return `import "./styles.css";\n${code}`
          }
        },
      },
    ],
    build: {
      write: false,
      sourcemap: false,
      lib: {
        entry,
        formats: ["es"],
        fileName: () => manifest.entry,
      },
      rolldownOptions: {
        output: { codeSplitting: false },
      },
    },
  })
  const files = (Array.isArray(result) ? result : [result]).flatMap(({ output }) => output)
  const entryChunk = files.find((file) => file.type === "chunk" && file.isEntry)
  if (!entryChunk) throw new Error("Build did not emit index.js.")
  const styles = files
    .filter((file) => file.type === "asset" && file.fileName.endsWith(".css"))
    .map(({ source }) => source.toString())

  // Build everything in memory first so a compiler error leaves the previous output intact.
  await mkdir(output, { recursive: true })
  await publishFile(manifest.entry, entryChunk.code)
  await publishFile(manifest.style, [utilities, ...styles].join("\n"))
  await publishFile("manifest.json", `${JSON.stringify(manifest, null, 2)}\n`)
  console.log(`Built ${manifest.id}@${manifest.version} into ${output}`)
}

async function watchPlugin() {
  let timer
  let queue = Promise.resolve()
  const enqueueBuild = () => {
    queue = queue.then(buildPlugin).catch((error) => console.error(error.message))
  }
  const scheduleBuild = () => {
    clearTimeout(timer)
    timer = setTimeout(enqueueBuild, 100)
  }
  watch(src, { recursive: true }, scheduleBuild)
  watch(root, (_event, fileName) => {
    if (fileName === "manifest.json") scheduleBuild()
  })
  enqueueBuild()
}

const [, , command, flag, ...rest] = process.argv
if (command !== "build" || (flag && flag !== "--watch") || rest.length > 0) {
  console.error("Usage: amby-plugin build [--watch]")
  process.exitCode = 1
} else {
  try {
    await (flag === "--watch" ? watchPlugin() : buildPlugin())
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
