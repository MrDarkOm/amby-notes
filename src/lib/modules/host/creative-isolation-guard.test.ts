import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import ts from "typescript"
import { describe, expect, it } from "vitest"

const SRC_ROOT = path.resolve(import.meta.dirname, "../../..")
const CREATIVE_ROOT = path.join(SRC_ROOT, "components/workspace/creative")
const ALLOWED_IMPORTERS = new Set([path.join(SRC_ROOT, "lib/modules/host/dev-creative-source.ts")])

function walkNonTestSources(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (full === CREATIVE_ROOT) continue
      out.push(...walkNonTestSources(full))
    } else if (
      /\.(ts|tsx|js|jsx|mts|mjs)$/u.test(entry.name) &&
      !/\.test\.(ts|tsx|js|jsx|mts|mjs)$/u.test(entry.name) &&
      !/\.test-support\.(ts|tsx)$/u.test(entry.name)
    ) {
      out.push(full)
    }
  }
  return out
}

function pointsIntoCreative(importerFile: string, specifier: string): boolean {
  if (
    specifier === "@/components/workspace/creative" ||
    specifier.startsWith("@/components/workspace/creative/")
  ) {
    return true
  }
  if (specifier.startsWith(".")) {
    const resolved = path.resolve(path.dirname(importerFile), specifier)
    return resolved === CREATIVE_ROOT || resolved.startsWith(CREATIVE_ROOT + path.sep)
  }
  return false
}

describe("Creative Workshop isolation guard", () => {
  it("forbids any non-test file outside creative/ (except dev-creative-source.ts) from importing creative/", () => {
    const violations: string[] = []

    for (const file of walkNonTestSources(SRC_ROOT)) {
      if (ALLOWED_IMPORTERS.has(file)) continue
      const sourceText = readFileSync(file, "utf8")
      const sf = ts.createSourceFile(
        file,
        sourceText,
        ts.ScriptTarget.Latest,
        true,
        file.endsWith(".tsx") || file.endsWith(".jsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
      )

      const record = (specifier: string, node: ts.Node) => {
        if (!pointsIntoCreative(file, specifier)) return
        const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf))
        violations.push(`${path.relative(SRC_ROOT, file)}:${line + 1} imports "${specifier}"`)
      }

      const visit = (node: ts.Node) => {
        if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
          record(node.moduleSpecifier.text, node)
        } else if (
          ts.isExportDeclaration(node) &&
          node.moduleSpecifier &&
          ts.isStringLiteral(node.moduleSpecifier)
        ) {
          record(node.moduleSpecifier.text, node)
        } else if (
          ts.isCallExpression(node) &&
          node.expression.kind === ts.SyntaxKind.ImportKeyword &&
          node.arguments[0] &&
          ts.isStringLiteral(node.arguments[0])
        ) {
          record(node.arguments[0].text, node)
        }
        ts.forEachChild(node, visit)
      }

      visit(sf)
    }

    expect(violations).toEqual([])
  })
})
