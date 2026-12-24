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
    return /\.tsx?$/u.test(name) && name !== "unused-keys.test.ts" ? [path] : []
  })

/**
 * Prefixes of keys that are built at run time and so never appear whole in the code. They are
 * found in the code itself: a string that starts like a key and continues with `${...}`
 * (`t(`help.guide.tips.${id}`)`, `t(`docEditor.copyPath_${mode}`)`). Everything under such a
 * prefix counts as used. Add a prefix here only when a key is built in a way that scan cannot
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

    const dynamicPrefixes = [
      // `foo.bar.${x}`, `foo.bar_${x}`
      ...text.matchAll(/["'`]([A-Za-z]\w*(?:\.\w+)*[._]?)(?=\$\{)/gu),
      // "foo.bar." + x
      ...text.matchAll(/["'`]([A-Za-z]\w*(?:\.\w+)*\.)(?=["'`])/gu),
    ]
      .map((match) => match[1])
      .filter((prefix) => roots.has(prefix.split(".")[0]))
    dynamicPrefixes.push(...manualDynamicPrefixes)

    const unused = keys.filter(
      (key) =>
        !text.includes(key.replace(pluralSuffix, "")) &&
        !dynamicPrefixes.some((prefix) => key.startsWith(prefix)),
    )
    expect(unused).toEqual([])
  }, 60_000)
})
