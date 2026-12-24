import { warn as defaultWarn } from "node:console"
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs"
import path from "node:path"
import { isValidPackageModuleId } from "../src/lib/modules/package-manager/validator.ts"
import { validatePluginTokens } from "../src/themes/plugin-tokens.ts"
import { toCanonicalModuleId } from "../src/lib/modules/types.ts"

/** @typedef {import("./dev-plugin-checkouts.mjs").DevPluginCheckout} DevPluginCheckout */

/**
 * @param {string} root
 * @param {{ AMBY_DEV_PLUGINS?: string, AMBY_CREATIVE_DIR?: string }} env
 * @param {(message: string) => void} warn
 * @returns {DevPluginCheckout[]}
 */
export function resolveDevPluginCheckouts(root, env, warn = defaultWarn) {
  const explicitDirs = (env.AMBY_DEV_PLUGINS ?? "")
    .split(path.delimiter)
    .map((dir) => dir.trim())
    .filter(Boolean)
  const legacyDir = env.AMBY_CREATIVE_DIR?.trim()
  // The official plugins are found next to this repository without any setting.
  const workshopDir = path.resolve(root, "../AmbyNotes-CreativeWorkshop")
  const defaultDirs = [
    ...(legacyDir ? [] : [workshopDir]),
    path.resolve(root, "../AmbyNotes-Excalidraw"),
  ]
  const dirs = new Set(explicitDirs.map((dir) => path.resolve(root, dir)))
  if (legacyDir) dirs.add(path.resolve(root, legacyDir))
  const implicitDirs = new Set(defaultDirs.filter((dir) => !dirs.has(dir) && existsSync(dir)))
  for (const dir of implicitDirs) dirs.add(dir)

  /** @type {Map<string, DevPluginCheckout>} */
  const checkouts = new Map()
  const visited = new Set()
  for (const configuredDir of dirs) {
    try {
      const dir = realpathSync(configuredDir)
      if (visited.has(dir)) continue
      visited.add(dir)

      const manifest = JSON.parse(readFileSync(path.join(dir, "manifest.json"), "utf8"))
      if (!isValidPackageModuleId(manifest?.id)) throw new Error("invalid manifest.json id")
      const id = toCanonicalModuleId(manifest.id)
      if (checkouts.has(id)) {
        // A checkout that was named wins over the one that was found.
        if (implicitDirs.has(configuredDir)) continue
        throw new Error(`duplicate plugin id "${id}"`)
      }

      const packagePath = path.join(dir, "package.json")
      const packageJson = existsSync(packagePath)
        ? JSON.parse(readFileSync(packagePath, "utf8"))
        : undefined
      const devEntry = packageJson?.amby?.devEntry
      const relativeEntry =
        devEntry === undefined
          ? id === "amby.creative"
            ? "src/creative-module.tsx"
            : "src/main.tsx"
          : devEntry
      if (
        typeof relativeEntry !== "string" ||
        !relativeEntry.trim() ||
        path.isAbsolute(relativeEntry)
      ) {
        throw new Error("amby.devEntry must be a relative file path")
      }
      const entry = realpathSync(path.resolve(dir, relativeEntry))
      if (!entry.startsWith(dir + path.sep) || !statSync(entry).isFile()) {
        throw new Error("amby.devEntry must point to a file inside the checkout")
      }
      const { name, version, author, tokens } = manifest
      if (tokens !== undefined && !validatePluginTokens(id, tokens)) {
        throw new Error("invalid manifest.json tokens")
      }
      checkouts.set(id, {
        id,
        dir,
        entry,
        ...(tokens !== undefined && { tokens }),
        ...(typeof name === "string" && { name }),
        ...(typeof version === "string" && { version }),
        ...(typeof author === "string" && { author }),
      })
    } catch (error) {
      warn(
        `[amby-dev-plugins] Skipping "${configuredDir}": ${error instanceof Error ? error.message : String(error)}`,
      )
    }
  }
  return [...checkouts.values()]
}
