import { describe, expect, it } from "vitest"
import { SUPPORTED_LANGUAGES } from "@/locales/resources"
import { THEMABLE_TOKENS } from "./tokens"

const dictionaries = import.meta.glob<Record<string, unknown>>("../locales/*.ts", {
  eager: true,
})

type Labels = { settings: { appearance: { themeEditor: { tokens: Record<string, string> } } } }

describe("theme editor token labels", () => {
  it.each(SUPPORTED_LANGUAGES.map((language) => language.code))(
    "labels every themable registry token in %s",
    (code) => {
      const module = dictionaries[`../locales/${code}.ts`]
      const dictionary = Object.values(module).find(
        (value) => typeof value === "object" && value !== null && "settings" in value,
      ) as Labels
      const labels = dictionary.settings.appearance.themeEditor.tokens
      const missing = THEMABLE_TOKENS.map((spec) => spec.name.replace(/^--/u, "")).filter(
        (key) => !labels[key]?.trim(),
      )
      expect(missing).toEqual([])
      expect(
        Object.keys(labels).filter((key) => !THEMABLE_TOKENS.some((s) => s.name === `--${key}`)),
      ).toEqual([])
    },
  )
})
