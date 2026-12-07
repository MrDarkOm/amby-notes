import { readFileSync, readdirSync, statSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { creativeLocaleResources } from "./resources"

const creativeRoot = path.resolve(import.meta.dirname, "..")

const leaves = (value: Record<string, unknown>, prefix = ""): Record<string, string> =>
  Object.entries(value).reduce<Record<string, string>>((all, [name, child]) => {
    if (typeof child === "object" && child !== null) {
      return { ...all, ...leaves(child as Record<string, unknown>, `${prefix}${name}.`) }
    }
    return { ...all, [`${prefix}${name}`]: String(child) }
  }, {})

const sourceFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) return sourceFiles(full)
    return /\.tsx?$/u.test(name) &&
      full !== path.join(creativeRoot, "locales", "resources.ts") &&
      name !== "resources.test.ts"
      ? [full]
      : []
  })

const pluralForms: Record<string, readonly string[]> = {
  ru: ["one", "few", "many", "other"],
  en: ["one", "other"],
}
const requiredForms: Record<string, readonly string[]> = {
  ru: ["one", "few", "many"],
  en: ["one", "other"],
}

const pluralSuffix = /_(zero|one|two|few|many|other)$/u
const placeholders = (text: string) =>
  [...text.matchAll(/\{\{\s*([\w.]+)\s*(?:,[^}]*)?\}\}/gu)].map((m) => m[1]).sort()
const isPluralKey = (key: string, entries: Record<string, string>) =>
  pluralSuffix.test(key) &&
  (`${key.replace(pluralSuffix, "")}_one` in entries ||
    `${key.replace(pluralSuffix, "")}_other` in entries)
const baseKey = (key: string) => key.replace(pluralSuffix, "")
const bases = (keys: string[]) => [...new Set(keys.map(baseKey))].sort()

describe("Creative Workshop localization bundle", () => {
  const dictionaries = Object.fromEntries(
    Object.entries(creativeLocaleResources).map(([code, bundle]) => [
      code,
      leaves(bundle as unknown as Record<string, unknown>),
    ]),
  )

  it("uses only the plural forms each language has", () => {
    for (const [code, entries] of Object.entries(dictionaries)) {
      const allowed = pluralForms[code]
      const wrong = Object.keys(entries).filter((key) => {
        const form = pluralSuffix.exec(key)?.[1]
        return (
          isPluralKey(key, entries) &&
          form !== undefined &&
          allowed !== undefined &&
          !allowed.includes(form)
        )
      })
      expect(wrong, `${code}: plural forms the language does not use`).toEqual([])
    }
  })

  it("has the same set of keys in every language (plural forms aside)", () => {
    const reference = bases(Object.keys(dictionaries.ru))
    for (const [code, entries] of Object.entries(dictionaries)) {
      expect(bases(Object.keys(entries)), `${code} keys`).toEqual(reference)
    }
  })

  it("gives every plural key all the forms its language needs", () => {
    for (const [code, entries] of Object.entries(dictionaries)) {
      const forms = requiredForms[code] ?? []
      const keys = Object.keys(entries)
      for (const base of new Set(keys.filter((k) => isPluralKey(k, entries)).map(baseKey))) {
        const missing = forms.filter(
          (form) => !(`${base}_${form}` in entries) && !(form === "other" && base in entries),
        )
        expect(missing, `${code}: ${base} lacks forms`).toEqual([])
      }
    }
  })

  it("keeps the same {{placeholders}} in every translation of a key", () => {
    const ru = dictionaries.ru
    const en = dictionaries.en
    const differing: string[] = []
    for (const [key, text] of Object.entries(ru)) {
      const counterpart = en[key] ?? en[`${baseKey(key)}_other`]
      if (counterpart === undefined) continue
      const a = placeholders(text)
      const b = placeholders(counterpart)
      const strip = (list: string[]) =>
        isPluralKey(key, ru) ? list.filter((n) => n !== "count") : list
      if (JSON.stringify(strip(a)) !== JSON.stringify(strip(b))) {
        differing.push(`${key}: ${a} vs ${b}`)
      }
    }
    expect(differing).toEqual([])
  })

  it("has no unused keys in the Workshop source", () => {
    const keys = Object.keys(dictionaries.ru)
    const roots = new Set(Object.keys(creativeLocaleResources.ru))
    const text = sourceFiles(creativeRoot)
      .map((file) => readFileSync(file, "utf8"))
      .join("\n")
    const dynamicPrefixes = [
      ...text.matchAll(/["'`]([A-Za-z]\w*(?:\.\w+)*[._]?)(?=\$\{)/gu),
      ...text.matchAll(/["'`]([A-Za-z]\w*(?:\.\w+)*\.)(?=["'`])/gu),
    ]
      .map((match) => match[1])
      .filter((prefix) => roots.has(prefix.split(".")[0]))

    // `creative.preset.headings.*` and `creative.preset.properties.*` are read directly
    // from `creativeLocaleResources` as typed objects in `dossier-frame.tsx` and `dossier-model.ts`.
    dynamicPrefixes.push("creative.preset.headings.", "creative.preset.properties.")

    const unused = keys.filter(
      (key) =>
        !text.includes(key.replace(pluralSuffix, "")) &&
        !dynamicPrefixes.some((prefix) => key.startsWith(prefix)),
    )
    expect(unused).toEqual([])
  })
})
