import console from "node:console"
import process from "node:process"
import { URL } from "node:url"
import { readFileSync } from "node:fs"
import ts from "typescript"

const localeDirectory = new URL("../src/locales/", import.meta.url)
const registry = readFileSync(new URL("resources.ts", localeDirectory), "utf8")
const languages = [...registry.matchAll(/\bcode:\s*"([^"]+)"/gu)].map((match) => match[1])
const suffix = /_(zero|one|two|few|many|other)$/u
const stem = (key) => key.replace(suffix, "")

function readKeys(language) {
  const file = `${language}.ts`
  const source = ts.createSourceFile(
    file,
    readFileSync(new URL(file, localeDirectory), "utf8"),
    ts.ScriptTarget.Latest,
    true,
  )
  const declaration = source.statements.find(ts.isVariableStatement)
  const initializer = declaration?.declarationList.declarations[0].initializer
  const dictionary =
    initializer && ts.isSatisfiesExpression(initializer) ? initializer.expression : initializer

  function keys(value, prefix = "") {
    if (!value || !ts.isObjectLiteralExpression(value)) {
      throw new Error(`${file}: expected a dictionary at ${prefix || "the root"}`)
    }
    return value.properties.flatMap((property) => {
      if (
        !ts.isPropertyAssignment(property) ||
        (!ts.isIdentifier(property.name) && !ts.isStringLiteral(property.name))
      ) {
        throw new Error(`${file}: expected a literal key in ${prefix || "the root"}`)
      }
      const key = prefix + property.name.text
      return ts.isStringLiteralLike(property.initializer)
        ? [key]
        : keys(property.initializer, key + ".")
    })
  }
  return keys(dictionary)
}

const source = readKeys("ru")
const plurals = new Set(source.filter((key) => key.endsWith("_one")).map(stem))
const normalize = (keys) => new Set(keys.map((key) => (plurals.has(stem(key)) ? stem(key) : key)))
const expected = normalize(source)

for (const language of languages) {
  const actual = normalize(readKeys(language))
  const missing = [...expected].filter((key) => !actual.has(key)).sort()
  const obsolete = [...actual].filter((key) => !expected.has(key)).sort()
  console.log(`${language}: ${missing.length} missing, ${obsolete.length} obsolete`)
  for (const key of missing) console.log(`  Missing  ${key}`)
  for (const key of obsolete) console.log(`  Obsolete ${key}`)
  if (missing.length || obsolete.length) process.exitCode = 1
}
