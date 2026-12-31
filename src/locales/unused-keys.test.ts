import { readFileSync, readdirSync, statSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import { SUPPORTED_LANGUAGES, localeResources } from "./resources"

const sourceRoot = fileURLToPath(new URL("../", import.meta.url))

const leafKeys = (value: Record<string, unknown>, prefix = ""): string[] =>
  Object.entries(value).flatMap(([name, child]) =>
    typeof child === "object" && child !== null
      ? leafKeys(child as Record<string, unknown>, `${prefix}${name}.`)
      : [`${prefix}${name}`],
  )

const sourceFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = `${dir}${name}`
    if (statSync(path).isDirectory()) return sourceFiles(`${path}/`)
    // Tests count as users: a test that names a key states that the key must exist.
    return /\.(?:tsx?|json)$/u.test(name) && name !== "unused-keys.test.ts" ? [path] : []
  })

/**
 * Prefixes of keys that are built at run time and so never appear whole in the code. They are
 * found in the code itself: a string that starts like a key and continues with `${...}`
 * (`t(`help.guide.tips.${id}`)`, `t(`docEditor.copyPath_${mode}`)`). A key under such a prefix
 * counts as used when the added part is a word of the code. Add a prefix here only when a key is built in a way that scan cannot
 * see (for example from two variables), and say where it is built.
 */
const manualDynamicPrefixes: readonly string[] = [
  // Read as an object by src/lib/old-webview-screen.ts, before i18n can run.
  "startup.oldWebView.",
]

const pluralSuffix = /_(?:zero|one|two|few|many|other)$/u

/** A language's dictionary: `src/locales/<code>.ts` for a supported language. */
const isDictionary = (path: string) =>
  SUPPORTED_LANGUAGES.some(({ code }) => path.endsWith(`/locales/${code}.ts`))

describe("localization resources", () => {
  it("resolve literal translation keys used by the phone shell", () => {
    const keys = new Set(
      leafKeys(localeResources.ru.translation).map((key) => key.replace(pluralSuffix, "")),
    )
    const missing: string[] = []
    for (const path of sourceFiles(`${sourceRoot}components/workspace/mobile/`)) {
      if (path.includes(".test.")) continue
      for (const [, key] of readFileSync(path, "utf8").matchAll(/\bt\("([\w.]+)"/gu)) {
        if (!keys.has(key)) missing.push(`${path}: ${key}`)
      }
    }
    expect(missing).toEqual([])
  })

  it("have no key that nothing in the code uses", () => {
    const keys = leafKeys(localeResources.ru.translation)
    const roots = new Set(Object.keys(localeResources.ru.translation))
    // The dictionaries themselves are not users of their keys.
    const text = sourceFiles(sourceRoot)
      .filter((path) => !isDictionary(path))
      .map((path) => readFileSync(path, "utf8"))
      .join("\n")

    // Whole keys only: `foo.barBaz` in the code does not make `foo.bar` used.
    const mentioned = new Set(text.match(/[A-Za-z]\w*(?:\.\w+)+/gu))
    const words = new Set(text.toLowerCase().match(/\w+/gu))

    const dynamicKeys = [
      // `foo.bar.${x}`, `foo.bar_${x}`, `foo.${x}Title`
      ...text.matchAll(/["'`]([A-Za-z]\w*(?:\.\w+)*[._]?)\$\{[^}]*\}(\w*)/gu),
      // "foo.bar." + x
      ...text.matchAll(/["'`]([A-Za-z]\w*(?:\.\w+)*\.)()(?=["'`])/gu),
    ]
      .map(([, prefix, suffix]) => ({ prefix, suffix }))
      .filter(({ prefix }) => roots.has(prefix.split(".")[0]))

    // The part a dynamic key adds must itself be a word somewhere in the code. Parts with other
    // characters (`status:todo`, `color-accent`) come from Rust or the token registry.
    const builtAtRunTime = (key: string) =>
      dynamicKeys.some(
        ({ prefix, suffix }) =>
          key.startsWith(prefix) &&
          key.endsWith(suffix) &&
          key
            .slice(prefix.length, key.length - suffix.length)
            .split(".")
            .every((part) => !/^\w+$/u.test(part) || words.has(part.toLowerCase())),
      )

    const unused = keys.filter((key) => {
      const base = key.replace(pluralSuffix, "")
      return (
        !mentioned.has(base) &&
        !builtAtRunTime(base) &&
        !manualDynamicPrefixes.some((prefix) => key.startsWith(prefix))
      )
    })
    expect(unused).toEqual([])
  }, 60_000)
})
