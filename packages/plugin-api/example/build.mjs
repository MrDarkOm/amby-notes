import console from "node:console"
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import process from "node:process"
import { fileURLToPath } from "node:url"
import { build as viteBuild } from "vite"
import react from "@vitejs/plugin-react"
import { sharedModuleImports } from "../shared-module-imports.mjs"
import { buildTailwindUtilities } from "../build-tailwind.mjs"

const __dirname = path.dirname(fileURLToPath(import.meta.url))

async function main() {
  const outDir = path.join(__dirname, "dist")
  const result = await viteBuild({
    configFile: false,
    root: __dirname,
    logLevel: "silent",
    mode: "production",
    plugins: [react(), sharedModuleImports()],
    build: {
      write: false,
      sourcemap: false,
      lib: {
        entry: path.join(__dirname, "src/index.tsx"),
        formats: ["es"],
        fileName: () => "main.js",
      },
      rollupOptions: {
        output: { codeSplitting: false },
      },
    },
  })

  const outputs = Array.isArray(result) ? result : [result]
  let mainJs = null
  for (const out of outputs) {
    for (const chunk of out.output) {
      if (chunk.type === "chunk" && chunk.isEntry) {
        mainJs = chunk.code
      }
    }
  }
  if (!mainJs) {
    throw new Error("Build did not emit main.js")
  }

  mkdirSync(outDir, { recursive: true })
  writeFileSync(path.join(outDir, "main.js"), mainJs, "utf8")
  copyFileSync(path.join(__dirname, "manifest.json"), path.join(outDir, "manifest.json"))
  const manifest = JSON.parse(readFileSync(path.join(__dirname, "manifest.json"), "utf8"))
  const utilities = await buildTailwindUtilities({
    pluginId: manifest.id,
    themeCss: readFileSync(path.join(__dirname, "src/theme.css"), "utf8"),
    content: [path.join(__dirname, "src/**/*.{ts,tsx}")],
  })
  const styles = readFileSync(path.join(__dirname, "src/styles.css"), "utf8")
  writeFileSync(path.join(outDir, "styles.css"), utilities + styles, "utf8")
  console.log(`Built ${manifest.id}@${manifest.version} into ${outDir}`)
  console.log(
    "  Zip dist/manifest.json, dist/main.js, dist/styles.css or upload as GitHub Release assets.",
  )
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
