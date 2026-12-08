import console from "node:console"
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import process from "node:process"
import { fileURLToPath } from "node:url"
import { build as viteBuild } from "vite"
import react from "@vitejs/plugin-react"
import ts from "typescript"
import { buildTailwindUtilities } from "../build-tailwind.mjs"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const SHARED_MODULES = new Set(["react", "react-dom", "react/jsx-runtime", "@amby/plugin-api"])

function rewriteSharedImports(code) {
  const sf = ts.createSourceFile("main.js", code, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS)
  const replacements = []
  let modCounter = 0

  for (const stmt of sf.statements) {
    if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteral(stmt.moduleSpecifier)) continue
    const spec = stmt.moduleSpecifier.text
    if (!SHARED_MODULES.has(spec)) {
      throw new Error(
        `Unexpected external import "${spec}". Bundle third-party packages into main.js.`,
      )
    }
    const call = `__ambyShared(${JSON.stringify(spec)})`
    const clause = stmt.importClause
    let replacement = `${call};`
    if (clause) {
      const defaultName = clause.name?.text
      const bindings = clause.namedBindings
      if (bindings && ts.isNamespaceImport(bindings)) {
        const ns = bindings.name.text
        replacement = defaultName
          ? `const ${ns}=${call};const ${defaultName}="default" in ${ns}?${ns}.default:${ns};`
          : `const ${ns}=${call};`
      } else if (bindings && ts.isNamedImports(bindings)) {
        const parts = bindings.elements.map((el) => {
          const local = el.name.text
          if (!el.propertyName) return local
          const prop = ts.isStringLiteral(el.propertyName)
            ? JSON.stringify(el.propertyName.text)
            : el.propertyName.text
          return `${prop}:${local}`
        })
        if (defaultName) {
          const tmp = `__ambyMod${modCounter++}`
          replacement =
            `const ${tmp}=${call};` +
            `const ${defaultName}="default" in ${tmp}?${tmp}.default:${tmp};` +
            (parts.length > 0 ? `const {${parts.join(",")}}=${tmp};` : "")
        } else {
          replacement = parts.length > 0 ? `const {${parts.join(",")}}=${call};` : `${call};`
        }
      } else if (defaultName) {
        const tmp = `__ambyMod${modCounter++}`
        replacement = `const ${tmp}=${call};const ${defaultName}="default" in ${tmp}?${tmp}.default:${tmp};`
      }
    }
    replacements.push({ start: stmt.getStart(sf), end: stmt.getEnd(), text: replacement })
  }

  let output = code
  for (let i = replacements.length - 1; i >= 0; i -= 1) {
    const r = replacements[i]
    output = output.slice(0, r.start) + r.text + output.slice(r.end)
  }

  const helper =
    "const __ambyShared=(id)=>{const reg=globalThis.__AMBY_SHARED_MODULES__;" +
    "if(!reg||!Object.prototype.hasOwnProperty.call(reg,id)){" +
    'throw new Error("Missing Amby shared module: "+id);}' +
    "return reg[id];};\n"

  return helper + output
}

async function main() {
  const outDir = path.join(__dirname, "dist")
  const result = await viteBuild({
    configFile: false,
    root: __dirname,
    logLevel: "silent",
    mode: "production",
    plugins: [
      react(),
      {
        name: "amby-community-shared-externals",
        enforce: "pre",
        resolveId(source) {
          if (SHARED_MODULES.has(source)) return { id: source, external: true }
          return null
        },
        generateBundle(_options, bundle) {
          for (const item of Object.values(bundle)) {
            if (item.type === "chunk" && item.isEntry) {
              item.code = rewriteSharedImports(item.code)
            }
          }
        },
      },
    ],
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
