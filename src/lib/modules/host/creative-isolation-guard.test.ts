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

function walkAllCreativeFiles(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      out.push(...walkAllCreativeFiles(full))
    } else if (/\.(ts|tsx|js|jsx|mts|mjs)$/u.test(entry.name)) {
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

function escapesCreative(importerFile: string, specifier: string): boolean {
  if (specifier.startsWith("@/")) return true
  if (specifier.startsWith(".")) {
    const resolved = path.resolve(path.dirname(importerFile), specifier)
    return resolved !== CREATIVE_ROOT && !resolved.startsWith(CREATIVE_ROOT + path.sep)
  }
  return false
}

function collectSpecifiers(
  file: string,
  includeViMocks: boolean,
): Array<{ specifier: string; line: number }> {
  const sourceText = readFileSync(file, "utf8")
  const sf = ts.createSourceFile(
    file,
    sourceText,
    ts.ScriptTarget.Latest,
    true,
    file.endsWith(".tsx") || file.endsWith(".jsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  )
  const found: Array<{ specifier: string; line: number }> = []

  const record = (specifier: string, node: ts.Node) => {
    const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf))
    found.push({ specifier, line: line + 1 })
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
    } else if (
      includeViMocks &&
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      ts.isIdentifier(node.expression.expression) &&
      node.expression.expression.text === "vi" &&
      (node.expression.name.text === "mock" || node.expression.name.text === "doMock") &&
      node.arguments[0] &&
      ts.isStringLiteral(node.arguments[0])
    ) {
      record(node.arguments[0].text, node)
    } else if (
      ts.isImportTypeNode(node) &&
      ts.isLiteralTypeNode(node.argument) &&
      ts.isStringLiteral(node.argument.literal)
    ) {
      record(node.argument.literal.text, node)
    }
    ts.forEachChild(node, visit)
  }

  visit(sf)
  return found
}

describe("Creative Workshop isolation guard", () => {
  it("forbids any non-test file outside creative/ (except dev-creative-source.ts) from importing creative/", () => {
    const violations: string[] = []

    for (const file of walkNonTestSources(SRC_ROOT)) {
      if (ALLOWED_IMPORTERS.has(file)) continue
      for (const { specifier, line } of collectSpecifiers(file, false)) {
        if (pointsIntoCreative(file, specifier)) {
          violations.push(`${path.relative(SRC_ROOT, file)}:${line} imports "${specifier}"`)
        }
      }
    }

    expect(violations).toEqual([])
  })

  it("forbids any file under creative/ (runtime or test) from importing @/... or escaping creative/ via relative paths", () => {
    const violations: string[] = []

    for (const file of walkAllCreativeFiles(CREATIVE_ROOT)) {
      const isTestOrSupport =
        /\.test\.(ts|tsx|js|jsx|mts|mjs)$/u.test(file) || /\.test-support\.(ts|tsx)$/u.test(file)
      for (const { specifier, line } of collectSpecifiers(file, true)) {
        if (escapesCreative(file, specifier)) {
          violations.push(`${path.relative(SRC_ROOT, file)}:${line} imports "${specifier}"`)
        } else if (!isTestOrSupport && specifier === "@amby/plugin-api/testing") {
          violations.push(
            `${path.relative(SRC_ROOT, file)}:${line} runtime file imports "${specifier}"`,
          )
        }
      }
    }

    expect(violations).toEqual([])
  })
})
