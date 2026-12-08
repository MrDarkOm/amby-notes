/**
 * Host shared-module registry for official dynamically loaded packages (e.g. `amby.creative`).
 *
 * Exposing only React and `@amby/plugin-api` on one global host object guarantees that a
 * dynamically imported package shares the exact same React and host API runtime instances
 * while bundling its own third-party dependencies (lucide-react, zustand, motion/react, etc.).
 *
 * `shared-modules.test.ts` checks this registry against the host contract and verifies no
 * app internals or Workshop-owned modules leak into `SHARED_MODULES`.
 */
import * as m_react from "react"
import * as m_react_dom from "react-dom"
import * as m_react_jsx_runtime from "react/jsx-runtime"
import * as m_plugin_api from "./plugin-api-runtime"

export const SHARED_MODULES_GLOBAL_KEY = "__AMBY_SHARED_MODULES__"

export const SHARED_MODULES: Readonly<Record<string, Record<string, unknown>>> = Object.freeze({
  "@amby/plugin-api": m_plugin_api,
  react: m_react,
  "react-dom": m_react_dom,
  "react/jsx-runtime": m_react_jsx_runtime,
})

/** Exposes the host shared-module registry on `globalThis` for dynamically imported packages. */
export function installSharedModulesRegistry(): Readonly<Record<string, Record<string, unknown>>> {
  ;(globalThis as Record<string, unknown>)[SHARED_MODULES_GLOBAL_KEY] = SHARED_MODULES
  return SHARED_MODULES
}
