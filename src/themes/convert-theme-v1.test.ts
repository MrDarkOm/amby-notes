import { describe, expect, it } from "vitest"
import { convertThemeV1 } from "./convert-theme-v1"

describe("format 1 theme conversion", () => {
  const legacy = { format: "amby-theme", version: 1, id: "forest", name: "Forest", mode: "dark" }

  it("keeps the canonical token regardless of input order and separates map decisions from losses", () => {
    expect(
      convertThemeV1({
        ...legacy,
        tokens: {
          "--card-foreground": "20 10% 90%",
          "--foreground": "30 10% 90%",
          "--note-surface": "hsl(var(--popover))",
          "--workspace-bg": "#000",
          "--unknown": "red",
        },
      }),
    ).toMatchObject({
      theme: {
        id: "forest",
        version: 2,
        tokens: {
          "--color-fg": "hsl(30 10% 90%)",
          "--color-editor-bg": "var(--color-surface-overlay)",
        },
      },
      byDesign: ["--card-foreground", "--workspace-bg"],
      skippedTokens: ["--unknown"],
    })
  })

  it("compares competing aliases with the final canonical value", () => {
    expect(
      convertThemeV1({
        ...legacy,
        tokens: {
          "--card-foreground": "20 10% 90%",
          "--popover-foreground": "30 10% 90%",
          "--foreground": "30 10% 90%",
        },
      }),
    ).toMatchObject({
      byDesign: ["--card-foreground"],
      skippedTokens: [],
    })
  })

  it("keeps a theme whose only override is an approved drop", () => {
    expect(convertThemeV1({ ...legacy, tokens: { "--workspace-bg": "#000" } })).toMatchObject({
      theme: { id: "forest", tokens: {} },
      byDesign: ["--workspace-bg"],
      skippedTokens: [],
    })
  })

  it("reports invalid overrides even when a valid canonical value exists", () => {
    expect(
      convertThemeV1({
        ...legacy,
        tokens: { "--foreground": "30 10% 90%", "--card-foreground": "invalid" },
      }),
    ).toMatchObject({
      theme: { tokens: { "--color-fg": "hsl(30 10% 90%)" } },
      byDesign: [],
      skippedTokens: ["--card-foreground"],
    })
  })

  it("keeps an alias without a canonical value and rejects an unconvertible theme", () => {
    expect(
      convertThemeV1({ ...legacy, tokens: { "--secondary": "0 0% 50%" } }).theme?.tokens,
    ).toEqual({ "--color-surface-sunken": "hsl(0 0% 50%)" })
    expect(convertThemeV1({ ...legacy, tokens: { "--foreground": "hsl(nope)" } }).theme).toBeNull()
  })
})

const releasedPalettes = import.meta.glob<{
  default: { id: string; mode: "light" | "dark"; tokens: Record<string, string> }
}>("./fixtures/v1/*.json", { eager: true })
it.each(Object.values(releasedPalettes).map(({ default: raw }) => [raw.id, raw] as const))(
  "converts the released %s palette with its original identity",
  (_id, raw) => {
    const { theme, skippedTokens } = convertThemeV1(raw)
    expect(theme).toMatchObject({ version: 2, id: raw.id, mode: raw.mode })
    expect(skippedTokens).toEqual([])
    if (raw.tokens["--background"])
      expect(theme?.tokens["--color-surface"]).toBe(`hsl(${raw.tokens["--background"]})`)
    if (raw.tokens["--note-surface-shadow"])
      expect(theme?.tokens["--shadow-editor-surface"]).toBe(raw.tokens["--note-surface-shadow"])
    if (raw.id === "gruvbox") {
      expect(theme?.tokens["--color-editor-bg"]).toBe("var(--color-surface-overlay)")
    }
  },
)
