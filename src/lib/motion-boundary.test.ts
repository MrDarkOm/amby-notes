import fs from "node:fs"
import path from "node:path"

import { describe, expect, it } from "vitest"

const sourceRoot = path.resolve(process.cwd(), "src")
const sourceExtensions = new Set([".css", ".ts", ".tsx"])

function sourceFiles(directory: string): string[] {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const absolutePath = path.join(directory, entry.name)
    if (entry.isDirectory()) return sourceFiles(absolutePath)
    return sourceExtensions.has(path.extname(entry.name)) ? [absolutePath] : []
  })
}

// The one CSS transition allowed: hover/press colour feedback on interactive elements. It changes
// only colours, uses the motion tokens (zero under reduced motion) and orchestrates nothing.
const interactionCss = path.join(sourceRoot, "themes/base/interaction.css")
const COLOUR_PROPERTIES = new Set([
  "color",
  "background-color",
  "border-color",
  "outline-color",
  "text-decoration-color",
  "fill",
  "stroke",
  "box-shadow",
])

describe("Motion boundary", () => {
  it("allows only colour transitions on the motion tokens in interaction.css", () => {
    const source = fs.readFileSync(interactionCss, "utf8")
    expect(source).not.toMatch(/@keyframes\b|\banimation(?:-[a-z-]+)?\s*:/)
    const transitions = [...source.matchAll(/\btransition(-[a-z-]+)?\s*:\s*([^;]+);/g)]
    for (const [, kind, value] of transitions) {
      if (kind === "-property") {
        const properties = value.split(",").map((property) => property.trim())
        expect(properties.filter((property) => !COLOUR_PROPERTIES.has(property))).toEqual([])
      } else if (kind === "-duration") {
        expect(value.trim()).toMatch(/^var\(--duration-[a-z]+\)$/)
      } else if (kind === "-timing-function") {
        expect(value.trim()).toMatch(/^var\(--ease-[a-z]+\)$/)
      } else {
        expect.fail(`unexpected transition${kind ?? ""} in interaction.css`)
      }
    }
  })

  it("keeps application animation orchestration out of CSS and Tailwind utilities", () => {
    const violations = sourceFiles(sourceRoot).flatMap((file) => {
      if (file.endsWith("motion-boundary.test.ts")) return []
      if (file === interactionCss) return []
      const source = fs.readFileSync(file, "utf8")
      const patterns = [
        /(?:^|[\s"'`])(?:[a-z-]+:)*animate-[\w-[\]]+/gm,
        /(?:^|[\s"'`])(?:[a-z-]+:)*transition-[\w-[\],]+(?=[\s"'`])/gm,
        ...(file.endsWith(".css")
          ? [/@keyframes\b/g, /\banimation(?:-[a-z-]+)?\s*:/g, /\btransition(?:-[a-z-]+)?\s*:/g]
          : []),
      ]

      return patterns.flatMap((pattern) =>
        [...source.matchAll(pattern)].map((match) => {
          const line = source.slice(0, match.index).split("\n").length
          return `${path.relative(sourceRoot, file)}:${line}: ${match[0].trim()}`
        }),
      )
    })

    expect(violations).toEqual([])
  })
})
