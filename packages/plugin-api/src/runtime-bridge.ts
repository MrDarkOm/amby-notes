/**
 * Internal runtime bridge for `@amby/plugin-api`.
 *
 * When a packaged plugin runs inside Amby Notes, the host exposes the concrete
 * `@amby/plugin-api` implementation via `globalThis.__AMBY_SHARED_MODULES__["@amby/plugin-api"]`
 * and rewrites static imports to read from it directly. In development and test
 * modes, Vite/Vitest aliases `@amby/plugin-api` directly to the host runtime module.
 *
 * This bridge exists so `packages/plugin-api` itself is valid, self-contained
 * TypeScript with zero imports from the Amby host application.
 */

const SHARED_MODULES_GLOBAL_KEY = "__AMBY_SHARED_MODULES__"
const PLUGIN_API_SPECIFIER = "@amby/plugin-api"
const PLUGIN_API_TESTING_SPECIFIER = "@amby/plugin-api/testing"

function getRuntimeModule<T extends Record<string, unknown>>(specifier: string): T {
  const registry = (globalThis as Record<string, unknown>)[SHARED_MODULES_GLOBAL_KEY] as
    Record<string, Record<string, unknown>> | undefined
  const mod = registry?.[specifier]
  if (!mod) {
    throw new Error(
      `Missing Amby host runtime for "${specifier}". Plugins must run inside the Amby Notes host or test harness.`,
    )
  }
  return mod as T
}

export function getHostExport<T>(name: string, specifier = PLUGIN_API_SPECIFIER): T {
  const mod = getRuntimeModule<Record<string, unknown>>(specifier)
  if (!(name in mod)) {
    throw new Error(`Amby host runtime "${specifier}" does not expose "${name}".`)
  }
  return mod[name] as T
}

export function getTestingExport<T>(name: string): T {
  return getHostExport<T>(name, PLUGIN_API_TESTING_SPECIFIER)
}
