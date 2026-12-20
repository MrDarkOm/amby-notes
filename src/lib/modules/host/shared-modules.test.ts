import * as React from "react"
import { describe, expect, it } from "vitest"
import * as pluginApiRuntime from "@/components/workspace/plugins/plugin-api-runtime"
import {
  SHARED_MODULES,
  SHARED_MODULES_GLOBAL_KEY,
  installSharedModulesRegistry,
} from "./shared-modules"

const EXPECTED_SHARED_SPECIFIERS = [
  "@amby/plugin-api",
  "react",
  "react-dom",
  "react/jsx-runtime",
] as const

describe("host shared-module registry", () => {
  it("exposes only React specifiers and @amby/plugin-api with zero app internals", () => {
    const actual = Object.keys(SHARED_MODULES).sort()
    expect(actual).toEqual([...EXPECTED_SHARED_SPECIFIERS])
    expect(actual.filter((id) => id.startsWith("@/"))).toEqual([])
  })

  it("exposes the exact same runtime instances as the host app", () => {
    expect(SHARED_MODULES["react"]).toBe(React)
    expect(SHARED_MODULES["@amby/plugin-api"]).toBe(pluginApiRuntime)
    for (const [id, mod] of Object.entries(SHARED_MODULES)) {
      expect(mod, `shared module "${id}" should be a non-null namespace object`).toBeTruthy()
      expect(typeof mod, `shared module "${id}" should be an object`).toBe("object")
    }
  })

  it("installs the registry onto globalThis under a single host object", () => {
    installSharedModulesRegistry()
    expect((globalThis as Record<string, unknown>)[SHARED_MODULES_GLOBAL_KEY]).toBe(SHARED_MODULES)
  })
})
