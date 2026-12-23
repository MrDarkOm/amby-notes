import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"

function source(path: string) {
  return readFileSync(new URL(`../../${path}`, import.meta.url), "utf8")
}

describe("emoji startup imports", () => {
  it("uses the same dynamic runtime loader for idle warmup and the picker", () => {
    const app = source("App.tsx")
    const warmup = source("components/workspace/emoji-picker-warmup.tsx")
    const panel = source("components/workspace/tiptap/EmojiPickerPanel.tsx")

    expect(app + warmup + panel).not.toMatch(/["'][^"']*\/picker-runtime["']/u)
    expect(warmup).toContain("loadEmojiPicker(language)")
    expect(panel).toContain("loadEmojiPicker(language)")
    const loader = source("lib/emoji/load-picker.ts")
    expect(loader.match(/["'][^"']*\/picker-runtime["']/gu)).toHaveLength(1)
    expect(loader).toMatch(/import\(["'][^"']*\/picker-runtime["']\)/u)
  })

  it("references the Russian vocabulary only through a dynamic import", () => {
    const sources = [
      "App.tsx",
      "components/workspace/emoji-picker-warmup.tsx",
      "components/workspace/tiptap/EmojiPickerPanel.tsx",
      "lib/emoji/load-picker.ts",
      "lib/emoji/picker-runtime.ts",
      "lib/emoji/picker-search.ts",
      "lib/emoji/search-keywords.ts",
      "locales/emoji-search.ts",
    ]
      .map(source)
      .join("\n")

    expect(sources.match(/["'][^"'\n]*emoji-search\/ru\.json["']/gu)).toHaveLength(1)
    expect(sources).toMatch(/import\(["'][^"']*emoji-search\/ru\.json["']\)/u)
  })
})
