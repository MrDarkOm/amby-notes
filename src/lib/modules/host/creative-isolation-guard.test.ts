import { existsSync, readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import ts from "typescript"
import { describe, expect, it } from "vitest"

const SRC_ROOT = path.resolve(import.meta.dirname, "../../..")
const CREATIVE_ROOT = path.join(SRC_ROOT, "components/workspace/creative")
const DEV_CREATIVE_SOURCE = path.join(SRC_ROOT, "lib/modules/host/dev-creative-source.ts")
const DEV_CREATIVE_VIRTUALS = new Set([
  "virtual:amby-dev-creative",
  "virtual:amby-dev-creative-style",
])

function walkAllSources(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      out.push(...walkAllSources(full))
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

function collectSpecifiers(file: string): Array<{ specifier: string; line: number }> {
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
  it("contains no Creative Workshop source directory inside the app repository", () => {
    expect(existsSync(CREATIVE_ROOT)).toBe(false)
  })

  it("forbids any file under src/ (runtime or test) from importing components/workspace/creative", () => {
    const violations: string[] = []

    for (const file of walkAllSources(SRC_ROOT)) {
      for (const { specifier, line } of collectSpecifiers(file)) {
        if (pointsIntoCreative(file, specifier)) {
          violations.push(`${path.relative(SRC_ROOT, file)}:${line} imports "${specifier}"`)
        }
      }
    }

    expect(violations).toEqual([])
  })

  it("restricts virtual:amby-dev-creative imports exclusively to dev-creative-source.ts", () => {
    const violations: string[] = []

    for (const file of walkAllSources(SRC_ROOT)) {
      if (file === DEV_CREATIVE_SOURCE) continue
      for (const { specifier, line } of collectSpecifiers(file)) {
        if (DEV_CREATIVE_VIRTUALS.has(specifier)) {
          violations.push(`${path.relative(SRC_ROOT, file)}:${line} imports "${specifier}"`)
        }
      }
    }

    expect(violations).toEqual([])
  })
})
