import { describe, expect, it } from "vitest"
import { loadLocale } from "./resources"

function flatten(tree: Record<string, unknown>, prefix = ""): Map<string, string> {
  const values = new Map<string, string>()
  for (const [name, value] of Object.entries(tree)) {
    const key = prefix + name
    if (typeof value === "string") values.set(key, value)
    else
      for (const [child, text] of flatten(value as Record<string, unknown>, key + "."))
        values.set(child, text)
  }
  return values
}

// The feature is called a sketch everywhere. "Draw" stays only as the verb of the drawing tool.
const drawingVerb = new Set(["sketch.draw", "canvas.brush", "help.guide.content.sketch"])

describe("sketch naming", () => {
  it("English never calls the feature Draw or Drawing", async () => {
    const offenders = [...flatten(await loadLocale("en")).entries()].filter(
      ([key, text]) => /\bDraw(?:ings?)?\b|\bdrawings?\b/u.test(text) && !drawingVerb.has(key),
    )
    expect(offenders.map(([key, text]) => `${key}: ${text}`)).toEqual([])
  })

  it("Russian uses one name for the feature, not both sketch and drawing", async () => {
    const offenders = [...flatten(await loadLocale("ru")).entries()].filter(([, text]) =>
      /[Рр]исунк/u.test(text),
    )
    expect(offenders.map(([key, text]) => `${key}: ${text}`)).toEqual([])
  })
})
