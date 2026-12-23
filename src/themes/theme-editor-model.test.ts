import { describe, expect, it } from "vitest"
import type { PluginTokenDeclaration } from "@/lib/modules/types"
import { THEMABLE_TOKENS, THEME_EDITOR_COLOR_TOKENS } from "./tokens"
import {
  buildEditorCategories,
  buildSavedTheme,
  validateEditorValue,
  validateThemeName,
  type EditorToken,
} from "./theme-editor-model"
import type { ThemeDefinitionV2 } from "./theme-definition"

const none = new Map<string, Record<string, PluginTokenDeclaration>>()
const plugin = new Map<string, Record<string, PluginTokenDeclaration>>([
  [
    "amby.creative",
    {
      "--color-plugin-amby-creative-card-bg": {
        kind: "color",
        light: "#ffffff",
        dark: "#000000",
        description: "Card background",
      },
    },
  ],
])

function flat(categories: ReturnType<typeof buildEditorCategories>, id?: string): EditorToken[] {
  return categories
    .filter((category) => !id || category.id === id)
    .flatMap((category) => category.groups.flatMap((group) => group.tokens))
}

describe("editor categories", () => {
  it("lists only primary colour controls alongside the other themable tokens", () => {
    const names = flat(buildEditorCategories(none))
      .filter((token) => !token.pluginId)
      .map((token) => token.name)
    const editable = THEMABLE_TOKENS.filter(
      (token) => token.category !== "color" || THEME_EDITOR_COLOR_TOKENS.has(token.name),
    )
    expect(names.slice().sort()).toEqual(editable.map((token) => token.name).sort())
    expect(new Set(names).size).toBe(names.length)
    expect(names).not.toContain("--color-menu-fg")
    expect(names).not.toContain("--color-panel-bg")
    expect(names).not.toContain("--color-editor-heading-h2")
  })

  it("orders the categories and groups the colours by tier", () => {
    const categories = buildEditorCategories(none)
    expect(categories.map((category) => category.id)).toEqual([
      "color",
      "type",
      "shape",
      "elevation",
      "plugins",
    ])
    const colours = categories[0].groups.map((group) => group.id)
    expect(colours).toEqual(["surfaces", "text", "lines", "accent", "status"])
    const group = (id: string) => categories[0].groups.find((item) => item.id === id)!.tokens
    expect(group("surfaces").map((token) => token.name)).toContain("--color-surface-raised")
    expect(group("surfaces").map((token) => token.name)).toContain("--color-editor-bg")
    expect(group("accent").map((token) => token.name)).toContain("--color-accent")
    expect(group("status").map((token) => token.name)).toContain("--color-danger")
    expect(group("lines").map((token) => token.name)).toContain("--color-line")
    expect(group("text").map((token) => token.name)).toContain("--color-fg")
    expect(flat(categories, "type").every((token) => token.kind === "font-family")).toBe(true)
    expect(flat(categories, "shape").every((token) => token.kind === "length")).toBe(true)
    expect(flat(categories, "elevation").every((token) => token.kind === "shadow")).toBe(true)
  })

  it("adds the tokens installed plugins declare, and keeps stored overrides of absent plugins", () => {
    const categories = buildEditorCategories(plugin)
    const tokens = flat(categories, "plugins")
    expect(tokens).toEqual([
      expect.objectContaining({
        name: "--color-plugin-amby-creative-card-bg",
        pluginId: "amby.creative",
        kind: "color",
        description: "Card background",
      }),
    ])
    expect(flat(buildEditorCategories(none), "plugins")).toEqual([])
  })
})

describe("editor values", () => {
  const colour: EditorToken = {
    name: "--color-accent",
    kind: "color",
    description: "",
    groupId: "accent",
  }
  it("accepts any CSS colour and rejects the rest", () => {
    expect(validateEditorValue(colour, " #112233 ")).toEqual({ ok: true, value: "#112233" })
    expect(validateEditorValue(colour, "oklch(60% 0.2 30)").ok).toBe(true)
    expect(validateEditorValue(colour, "not-a-colour").ok).toBe(false)
    expect(validateEditorValue(colour, "red; background: url(x)").ok).toBe(false)
  })
  it("validates lengths, shadows and fonts by kind", () => {
    const spec = (kind: EditorToken["kind"]): EditorToken => ({
      name: "--x",
      kind,
      description: "",
      groupId: "radii",
    })
    expect(validateEditorValue(spec("length"), "6px").ok).toBe(true)
    expect(validateEditorValue(spec("length"), "huge").ok).toBe(false)
    expect(validateEditorValue(spec("shadow"), "0 1px 2px #000").ok).toBe(true)
    expect(validateEditorValue(spec("shadow"), "url(x)").ok).toBe(false)
    expect(validateEditorValue(spec("font-family"), '"Iowan Old Style", serif').ok).toBe(true)
    expect(validateEditorValue(spec("font-family"), "a;b").ok).toBe(false)
  })
})

describe("theme names", () => {
  const themes = [{ id: "forest", name: "Forest" }] as ThemeDefinitionV2[]
  it("requires a name that is unique among user themes", () => {
    expect(validateThemeName("  ", themes, undefined)).toBe("required")
    expect(validateThemeName("forest", themes, undefined)).toBe("taken")
    expect(validateThemeName("Forest", themes, "forest")).toBeNull()
    expect(validateThemeName("Dune", themes, "forest")).toBeNull()
  })
})

describe("saving", () => {
  const original = {
    format: "amby-theme",
    version: 2,
    id: "forest",
    name: "Forest",
    author: "Ada",
    mode: "dark",
    tokens: { "--color-accent": "#111111" },
    plugins: { "gone.plugin": { "--color-plugin-gone-plugin-x": "#222222" } },
    extra: { keep: true },
  } as unknown as ThemeDefinitionV2

  it("keeps unknown fields and untouched plugin sections", () => {
    const saved = buildSavedTheme({
      original,
      id: "forest",
      name: " Forest 2 ",
      mode: "light",
      tokens: { "--color-accent": "#333333" },
      plugins: {},
    })
    expect(saved).toMatchObject({ name: "Forest 2", mode: "light", author: "Ada" })
    expect((saved as unknown as { extra: unknown }).extra).toEqual({ keep: true })
    expect(saved.plugins).toEqual(original.plugins)
    expect(saved.tokens).toEqual({ "--color-accent": "#333333" })
  })

  it("omits the plugins key for a new theme without overrides", () => {
    const saved = buildSavedTheme({
      id: "dune",
      name: "Dune",
      mode: "dark",
      tokens: {},
      plugins: {},
    })
    expect(saved).toEqual({
      format: "amby-theme",
      version: 2,
      id: "dune",
      name: "Dune",
      mode: "dark",
      tokens: {},
    })
  })

  it("merges edited plugin overrides into their section only", () => {
    const saved = buildSavedTheme({
      original,
      id: "forest",
      name: "Forest",
      mode: "dark",
      tokens: original.tokens as Record<string, string>,
      plugins: { "amby.creative": { "--color-plugin-amby-creative-card-bg": "#444444" } },
    })
    expect(saved.plugins).toEqual({
      ...original.plugins,
      "amby.creative": { "--color-plugin-amby-creative-card-bg": "#444444" },
    })
  })
})
