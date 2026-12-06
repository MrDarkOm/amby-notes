import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import * as React from "react"
import ts from "typescript"
import { describe, expect, it } from "vitest"
import { useProjectStore } from "@/components/workspace/creative/project-store"
import {
  SHARED_MODULES,
  SHARED_MODULES_GLOBAL_KEY,
  installSharedModulesRegistry,
} from "./shared-modules"

const SRC_ROOT = path.resolve(import.meta.dirname, "../../..")
const CREATIVE_ROOT = path.join(SRC_ROOT, "components/workspace/creative")

/**
 * Creative Workshop stores that the host workspace still imports statically until Stage 4.
 * Externalizing them into the shared-module registry guarantees one Zustand store instance
 * shared between the host app and the dynamically loaded `amby.creative` package.
 */
const SHARED_CREATIVE_STORES = [
  "@/components/workspace/creative/creative-nav-store",
  "@/components/workspace/creative/creative-placement-store",
  "@/components/workspace/creative/creative-settings-store",
  "@/components/workspace/creative/project-store",
]

function walkCreativeSources(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      out.push(...walkCreativeSources(full))
    } else if (/\.(ts|tsx)$/u.test(entry.name) && !/\.test\.(ts|tsx)$/u.test(entry.name)) {
      out.push(full)
    }
  }
  return out
}

function normalizeImportSpecifier(file: string, specifier: string): string | null {
  if (specifier.startsWith(".")) {
    const resolved = path.resolve(path.dirname(file), specifier)
    if (resolved.startsWith(CREATIVE_ROOT + path.sep) || resolved === CREATIVE_ROOT) {
      return null
    }
    return `@/${path.relative(SRC_ROOT, resolved).replace(/\\/gu, "/")}`
  }
  return specifier
}

function collectCreativeExternalValueImports(): string[] {
  const specs = new Set<string>(["react/jsx-runtime", ...SHARED_CREATIVE_STORES])

  for (const file of walkCreativeSources(CREATIVE_ROOT)) {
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
        const normalized = normalizeImportSpecifier(file, node.moduleSpecifier.text)
        if (normalized) {
          const clause = node.importClause
          const hasValue =
            !clause ||
            (!clause.isTypeOnly &&
              (Boolean(clause.name) ||
                (clause.namedBindings !== undefined &&
                  (ts.isNamespaceImport(clause.namedBindings) ||
                    clause.namedBindings.elements.some((el) => !el.isTypeOnly)))))
          if (hasValue) specs.add(normalized)
        }
      } else if (
        ts.isExportDeclaration(node) &&
        node.moduleSpecifier &&
        ts.isStringLiteral(node.moduleSpecifier)
      ) {
        const normalized = normalizeImportSpecifier(file, node.moduleSpecifier.text)
        if (normalized && !node.isTypeOnly) {
          const hasValue =
            !node.exportClause ||
            !ts.isNamedExports(node.exportClause) ||
            node.exportClause.elements.some((el) => !el.isTypeOnly)
          if (hasValue) specs.add(normalized)
        }
      } else if (
        ts.isCallExpression(node) &&
        node.expression.kind === ts.SyntaxKind.ImportKeyword &&
        node.arguments[0] &&
        ts.isStringLiteral(node.arguments[0])
      ) {
        const normalized = normalizeImportSpecifier(file, node.arguments[0].text)
        if (normalized) specs.add(normalized)
      }
      ts.forEachChild(node, visit)
    }

    visit(sf)
  }

  return Array.from(specs).sort()
}

describe("host shared-module registry", () => {
  it("exposes exactly the external value imports of Creative Workshop without drift", () => {
    const expected = collectCreativeExternalValueImports()
    const actual = Object.keys(SHARED_MODULES).sort()
    expect(actual).toEqual(expected)
  })

  it("exposes the exact same runtime instances as the host app", () => {
    expect(SHARED_MODULES["react"]).toBe(React)
    expect(
      (
        SHARED_MODULES["@/components/workspace/creative/project-store"] as {
          useProjectStore: unknown
        }
      ).useProjectStore,
    ).toBe(useProjectStore)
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
