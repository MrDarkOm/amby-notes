import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return sources(path)
    return /\.tsx?$/u.test(entry.name) && !/\.test\./u.test(entry.name) ? [path] : []
  })
}

// Tailwind 4 emits a spacing utility only for multiples of 0.25 (p-0.5, p-1.25); p-0.2 emits nothing.
const spacing =
  /(?<![\w-])-?(?:[mp][trblxyse]?|gap(?:-[xy])?|space-[xy]|size|[wh]|min-[wh]|max-[wh]|inset(?:-[xy])?|top|right|bottom|left)-(\d+\.\d+)(?![\w.])/gu

describe("Tailwind spacing values", () => {
  it("are multiples of 0.25 so that every class emits CSS", () => {
    const bad: string[] = []
    for (const file of sources(join(import.meta.dirname))) {
      const text = readFileSync(file, "utf8")
      for (const match of text.matchAll(spacing)) {
        if (Math.abs(Number(match[1]) * 4 - Math.round(Number(match[1]) * 4)) > 1e-9)
          bad.push(`${file.replace(import.meta.dirname, "src/components")}: ${match[0]}`)
      }
    }
    expect(bad).toEqual([])
  })
})
