import { readdirSync, readFileSync } from "node:fs"
import { join, relative, resolve, sep } from "node:path"

/**
 * The text of every source file under `src/<area>` whose name ends in one of `extensions`,
 * keyed by its path from `src`, such as `components/ui/button.tsx`.
 *
 * For tests that read the sources. They must not use `import.meta.glob` for this: Knip counts
 * every file such a pattern matches as used, and then finds no unused file or export at all.
 */
export function readSources(area: string, extensions: readonly string[]): Record<string, string> {
  const src = resolve(process.cwd(), "src")
  const root = join(src, area)
  const files = readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && extensions.some((end) => entry.name.endsWith(end)))
    .map((entry) => join(entry.parentPath, entry.name))
    .sort()
  return Object.fromEntries(
    files.map((file) => [relative(src, file).split(sep).join("/"), readFileSync(file, "utf8")]),
  )
}
