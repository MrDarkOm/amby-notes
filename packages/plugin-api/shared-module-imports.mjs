import ts from "typescript"
import { esmExternalRequirePlugin } from "vite"

const SHARED_MODULES = new Set(["react", "react-dom", "react/jsx-runtime", "@amby/plugin-api"])

function rewriteSharedImports(code) {
  const sf = ts.createSourceFile("index.js", code, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS)
  const replacements = []
  let modCounter = 0

  for (const stmt of sf.statements) {
    if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteral(stmt.moduleSpecifier)) continue
    const spec = stmt.moduleSpecifier.text
    if (!SHARED_MODULES.has(spec)) {
      throw new Error(
        `Unexpected external import "${spec}". Bundle third-party packages into the plugin entry.`,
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

/** Vite plugins: React and `@amby/plugin-api` come from the app, also for libraries that `require` them. */
export function sharedModuleImports() {
  return [esmExternalRequirePlugin({ external: [...SHARED_MODULES] }), sharedExternals()]
}

function sharedExternals() {
  return {
    name: "amby-community-shared-externals",
    enforce: "pre",
    resolveId(source) {
      if (SHARED_MODULES.has(source)) return { id: source, external: true }
      return null
    },
    generateBundle(_options, bundle) {
      for (const item of Object.values(bundle)) {
        if (item.type === "chunk" && item.isEntry) {
          // An inlined dynamic import is listed as an import of the file by itself.
          if (item.dynamicImports.some((file) => file !== item.fileName)) {
            this.error(
              "Bundle dynamic imports into the plugin entry and import shared modules statically.",
            )
          }
          item.code = rewriteSharedImports(item.code)
        }
      }
    },
  }
}
