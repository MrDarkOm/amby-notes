import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import * as React from "react"
import ts from "typescript"
import { describe, expect, it } from "vitest"
import * as pluginApiRuntime from "./plugin-api-runtime"
import {
  SHARED_MODULES,
  SHARED_MODULES_GLOBAL_KEY,
  installSharedModulesRegistry,
} from "./shared-modules"

const SRC_ROOT = path.resolve(import.meta.dirname, "../../..")
const CREATIVE_ROOT = path.join(SRC_ROOT, "components/workspace/creative")

const EXPECTED_SHARED_SPECIFIERS = [
  "@amby/plugin-api",
  "react",
  "react-dom",
  "react/jsx-runtime",
] as const

const FORBIDDEN_HOST_SINGLETON_PACKAGES = new Set([
  "react-i18next",
  "i18next",
  "@tauri-apps/api/event",
  "@tiptap/pm/state",
  "@tiptap/pm/view",
])

function walkCreativeRuntimeSources(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      out.push(...walkCreativeRuntimeSources(full))
    } else if (
      /\.(ts|tsx)$/u.test(entry.name) &&
      !/\.test\.(ts|tsx)$/u.test(entry.name) &&
      !/\.test-support\.(ts|tsx)$/u.test(entry.name)
    ) {
      out.push(full)
    }
  }
  return out
}

function collectCreativeExternalValueImports(): string[] {
  const specs = new Set<string>()

  for (const file of walkCreativeRuntimeSources(CREATIVE_ROOT)) {
    const sourceText = readFileSync(file, "utf8")
    const sf = ts.createSourceFile(
      file,
      sourceText,
      ts.ScriptTarget.Latest,
      true,
      file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
    )

    const visit = (node: ts.Node) => {
      if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
        const spec = node.moduleSpecifier.text
        if (!spec.startsWith(".")) {
          const clause = node.importClause
          const hasValue =
            !clause ||
            (!clause.isTypeOnly &&
              (Boolean(clause.name) ||
                (clause.namedBindings !== undefined &&
                  (ts.isNamespaceImport(clause.namedBindings) ||
                    clause.namedBindings.elements.some((el) => !el.isTypeOnly)))))
          if (hasValue) specs.add(spec)
        }
      } else if (
        ts.isExportDeclaration(node) &&
        node.moduleSpecifier &&
        ts.isStringLiteral(node.moduleSpecifier)
      ) {
        const spec = node.moduleSpecifier.text
        if (!spec.startsWith(".") && !node.isTypeOnly) {
          const hasValue =
            !node.exportClause ||
            !ts.isNamedExports(node.exportClause) ||
            node.exportClause.elements.some((el) => !el.isTypeOnly)
          if (hasValue) specs.add(spec)
        }
      } else if (
        ts.isCallExpression(node) &&
        node.expression.kind === ts.SyntaxKind.ImportKeyword &&
        node.arguments[0] &&
        ts.isStringLiteral(node.arguments[0])
      ) {
        const spec = node.arguments[0].text
        if (!spec.startsWith(".")) specs.add(spec)
      }
      ts.forEachChild(node, visit)
    }

    visit(sf)
  }

  return Array.from(specs).sort()
}

describe("host shared-module registry", () => {
  it("exposes only React specifiers and @amby/plugin-api with zero app internals", () => {
    const actual = Object.keys(SHARED_MODULES).sort()
    expect(actual).toEqual([...EXPECTED_SHARED_SPECIFIERS])
    expect(actual.filter((id) => id.startsWith("@/"))).toEqual([])
  })

  it("ensures Creative Workshop runtime never imports host singletons directly (must go through @amby/plugin-api)", () => {
    const valueImports = collectCreativeExternalValueImports()
    expect(valueImports).toContain("@amby/plugin-api")
    expect(valueImports.filter((id) => id.startsWith("@/"))).toEqual([])
    expect(valueImports.filter((id) => FORBIDDEN_HOST_SINGLETON_PACKAGES.has(id))).toEqual([])
    expect(valueImports).not.toContain("@amby/plugin-api/testing")
  })

  it("exposes the exact same runtime instances as the host app", () => {
    expect(SHARED_MODULES["react"]).toBe(React)
    expect(SHARED_MODULES["@amby/plugin-api"]).toBe(pluginApiRuntime)
    for (const [id, mod] of Object.entries(SHARED_MODULES)) {
      expect(mod, `shared module "${id}" should be a non-null namespace object`).toBeTruthy()
      expect(typeof mod, `shared module "${id}" should be an object`).toBe("object")
    }
  })

  it("installs the registry onto globalThis under a single host object", () => {
    installSharedModulesRegistry()
    expect((globalThis as Record<string, unknown>)[SHARED_MODULES_GLOBAL_KEY]).toBe(SHARED_MODULES)
  })
})
