// Builds the Excalidraw plugin into one `.amby-pkg`: a small entry, the editor as its second file and
// the styles. The package is not signed, so a published Amby refuses it; see docs/road/plugin-api.md.
import { Buffer } from "node:buffer"
import console from "node:console"
import crypto from "node:crypto"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import process from "node:process"
import { fileURLToPath, pathToFileURL } from "node:url"
import react from "@vitejs/plugin-react"
import { build } from "vite"
import { buildTailwindUtilities } from "../plugin-api/build-tailwind.mjs"
import { sharedModuleImports } from "../plugin-api/shared-module-imports.mjs"

const packageDir = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(packageDir, "../..")
const sketchDir = path.join(root, "src/components/workspace/sketch")
const excalidrawDir = path.join(root, "node_modules/@excalidraw/excalidraw/dist/prod")

/** Chinese glyphs, 12 MB: such text keeps the font of the system. */
const FONTS_LEFT_OUT = new Set(["Xiaolai"])

/**
 * Excalidraw asks a server for its fonts. Put them into the file, so that a drawing looks the same
 * offline and opening one tells nobody.
 */
function inlineFonts() {
  return {
    name: "excalidraw-inline-fonts",
    async transform(code, id) {
      if (!id.replaceAll("\\", "/").includes("@excalidraw/excalidraw/dist/prod")) return null
      const names = new Set(
        [...code.matchAll(/(["'`])(?:\.?\/)?(fonts\/(\w+)\/[\w-]+\.woff2)\1/gu)]
          .filter(([, , , family]) => !FONTS_LEFT_OUT.has(family))
          .map(([literal, , file]) => `${literal}\n${file}`),
      )
      let result = code
      for (const name of names) {
        const [literal, file] = name.split("\n")
        const font = await readFile(path.join(excalidrawDir, file))
        const url = `data:font/woff2;base64,${font.toString("base64")}`
        result = result.replaceAll(literal, () => JSON.stringify(url))
      }
      return result === code ? null : { code: result, map: null }
    },
  }
}

async function bundle(entry, fileName) {
  const result = await build({
    configFile: false,
    root,
    logLevel: "error",
    mode: "production",
    publicDir: false,
    define: { "process.env.NODE_ENV": '"production"' },
    resolve: { alias: [{ find: /^@\//u, replacement: `${path.join(root, "src")}/` }] },
    plugins: [react(), sharedModuleImports(), inlineFonts()],
    build: {
      write: false,
      sourcemap: false,
      minify: true,
      cssCodeSplit: false,
      lib: { entry, formats: ["es"], fileName: () => fileName },
      // `build.minify` leaves the spaces of an ES library in place.
      rolldownOptions: { output: { codeSplitting: false, minify: true } },
    },
  })
  const files = (Array.isArray(result) ? result : [result]).flatMap(({ output }) => output)
  const chunks = files.filter((file) => file.type === "chunk")
  if (chunks.length !== 1) throw new Error(`${fileName} was split into ${chunks.length} files`)
  const extra = files.filter((file) => file.type === "asset" && !file.fileName.endsWith(".css"))
  if (extra.length > 0) throw new Error(`Not in the package: ${extra.map((f) => f.fileName)}`)
  return {
    code: chunks[0].code,
    css: files.filter((file) => file.type === "asset").map(({ source }) => source.toString()),
  }
}

const sha256 = (text) => crypto.createHash("sha256").update(text, "utf8").digest("hex")

export async function buildExcalidrawPackage() {
  const manifest = JSON.parse(await readFile(path.join(packageDir, "manifest.json"), "utf8"))
  const [entry, editor, utilities, ownStyles] = await Promise.all([
    bundle(path.join(packageDir, "src/index.ts"), manifest.entry),
    bundle(path.join(sketchDir, "sketch-editor.tsx"), "editor.js"),
    buildTailwindUtilities({
      pluginId: manifest.id,
      content: [`${sketchDir}/**/*.{ts,tsx}`, `!${sketchDir}/**/*.test.{ts,tsx}`],
    }),
    readFile(path.join(root, "src/themes/areas/sketch.css"), "utf8"),
  ])
  const files = {
    [manifest.entry]: entry.code,
    "editor.js": editor.code,
    // The library first, then the rules that change it.
    [manifest.style]: [...editor.css, utilities, ownStyles].join("\n"),
  }
  const checksums = Object.fromEntries(
    Object.entries(files).map(([name, text]) => [name, sha256(text)]),
  )
  return { formatVersion: 1, manifest: { ...manifest, checksums }, files }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const built = await buildExcalidrawPackage()
  const { id, version } = built.manifest
  const target = path.join(packageDir, "dist", `${id}-${version}.unsigned.amby-pkg`)
  await mkdir(path.dirname(target), { recursive: true })
  await writeFile(target, JSON.stringify(built), "utf8")
  console.log(`Built ${path.relative(process.cwd(), target)} (unsigned, not for release)`)
  for (const [name, text] of Object.entries(built.files))
    console.log(`  ${name}: ${(Buffer.byteLength(text) / 1e3).toFixed(0)} KB`)
}
