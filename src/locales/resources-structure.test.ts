import { beforeAll, describe, expect, it } from "vitest"
import { SUPPORTED_LANGUAGES, loadLocale, type LanguageCode } from "./resources"

function flatten(tree: Record<string, unknown>, prefix = ""): Map<string, string> {
  const values = new Map<string, string>()
  for (const [name, value] of Object.entries(tree)) {
    const key = prefix + name
    if (typeof value === "string") values.set(key, value)
    else {
      for (const [child, text] of flatten(value as Record<string, unknown>, key + ".")) {
        values.set(child, text)
      }
    }
  }
  return values
}

const suffix = /_(zero|one|two|few|many|other)$/u
const stem = (key: string) => key.replace(suffix, "")
const pluralCategories = {
  ru: ["one", "few", "many", "other"],
  en: ["one", "other"],
  de: ["one", "other"],
  es: ["one", "many", "other"],
  fr: ["one", "many", "other"],
  it: ["one", "many", "other"],
  pl: ["one", "few", "many", "other"],
  "pt-BR": ["one", "many", "other"],
  tr: ["one", "other"],
  uk: ["one", "few", "many", "other"],
  ja: ["other"],
  "zh-CN": ["other"],
  ko: ["other"],
} satisfies Record<LanguageCode, string[]>

const placeholders = (text: string) =>
  [...text.matchAll(/\{\{\s*([\w.]+)\s*(?:,[^}]*)?\}\}/gu)].map((match) => match[1]).sort()
const markup = (text: string) =>
  [...text.matchAll(/<\/?[\w][\w-]*(?:\s[^<>]*)?\s*\/?>/gu)].map((match) => match[0]).sort()

describe("localization resources structure", () => {
  const dictionaries = new Map<LanguageCode, Map<string, string>>()
  const pluralKeys = new Set<string>()

  beforeAll(async () => {
    await Promise.all(
      SUPPORTED_LANGUAGES.map(async ({ code }) => {
        dictionaries.set(code, flatten(await loadLocale(code)))
      }),
    )
    for (const key of dictionaries.get("ru")!.keys()) {
      // The Russian source always has _one. Ordinary keys like too_many stay literal.
      if (key.endsWith("_one")) pluralKeys.add(stem(key))
    }
  })

  const base = (key: string) => (pluralKeys.has(stem(key)) ? stem(key) : key)
  const keySet = (entries: Map<string, string>) =>
    [...new Set([...entries.keys()].map(base))].sort()

  it("has the same keys in every language apart from plural forms", () => {
    const source = keySet(dictionaries.get("ru")!)
    for (const [code, entries] of dictionaries) {
      expect(keySet(entries), `${code} keys`).toEqual(source)
    }
  })

  it("has exactly the plural forms each language needs", () => {
    const differences: string[] = []
    for (const [code, entries] of dictionaries) {
      const expected = [...pluralCategories[code]].sort()
      const cldr = new Intl.PluralRules(code).resolvedOptions().pluralCategories.sort()
      expect(expected, code).toEqual(cldr)
      for (const key of pluralKeys) {
        const actual = expected.filter((form) => entries.has(`${key}_${form}`))
        if (entries.has(key) && !actual.includes("other")) actual.push("other")
        // ru, uk and pl use "other" only for fractions. Their count strings use whole numbers.
        const fractionalOther = ["ru", "uk", "pl"].includes(code)
        const missing = expected.filter(
          (form) => !actual.includes(form) && !(fractionalOther && form === "other"),
        )
        if (missing.length) differences.push(`${code} ${key}: missing ${missing.join(", ")}`)
      }
      for (const key of entries.keys()) {
        const form = suffix.exec(key)?.[1]
        if (form && pluralKeys.has(base(key)) && !expected.includes(form)) {
          differences.push(`${code} ${key}: unexpected plural form`)
        }
      }
    }
    expect(differences).toEqual([])
  })

  it("has no empty translations other than the context-dependent help description", () => {
    // HelpModal resolves this target through help.guide.content.<context>.
    const contextDescription = "help.guide.tips.content.description"
    for (const [code, entries] of dictionaries) {
      expect(entries.get(contextDescription), code).toBe("")
      const empty = [...entries]
        .filter(([key, text]) => key !== contextDescription && !text.trim())
        .map(([key]) => key)
      expect(empty, code).toEqual([])
    }
  })

  it("preserves source placeholders and tags in each translated form", () => {
    const source = dictionaries.get("ru")!
    const differences: string[] = []
    const signature = (key: string, value: string) =>
      JSON.stringify([
        // The source itself can spell a count literally in a plural form.
        placeholders(value).filter((name) => !pluralKeys.has(base(key)) || name !== "count"),
        markup(value),
      ])

    for (const [code, entries] of dictionaries) {
      for (const [key, text] of entries) {
        const root = base(key)
        const reference = source.get(key) ?? source.get(root) ?? source.get(`${root}_many`)
        if (reference !== undefined && signature(key, text) !== signature(key, reference)) {
          differences.push(
            `${code} ${key}: ${signature(key, text)} vs ${signature(key, reference)}`,
          )
        }
      }
    }
    expect(differences).toEqual([])
  })
})
