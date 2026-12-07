import { describe, expect, it } from "vitest"
import catalog from "../../../crates/amby-core/src/vault_tools/module-catalog.json"
import { MODULE_REGISTRY } from "@/components/workspace/modules"
import { moduleHost } from "@/lib/modules/host"
import i18n from "@/lib/i18n"
import { toCanonicalModuleId } from "./types"

describe("workspace module catalog", () => {
  it("uses the same built-ins, dependencies, labels and descriptions in the CLI and Settings", () => {
    expect(catalog.map((entry) => entry.id)).toEqual(
      MODULE_REGISTRY.map((module) => toCanonicalModuleId(module.id)),
    )
    for (const [index, module] of MODULE_REGISTRY.entries()) {
      const entry = catalog[index]
      expect(entry.requires).toEqual(Object.keys(module.manifest.dependencies ?? {}))
      for (const lng of ["en", "ru"] as const) {
        expect(entry[lng].name).toBe(i18n.t(module.labelKey, { lng }))
        expect(entry[lng].description).toBe(i18n.t(module.descriptionKey, { lng }))
      }
    }
    const creativeDef = moduleHost.getModuleDefinition("amby.creative")
    if (creativeDef) {
      expect(catalog.find((entry) => entry.id === "amby.creative")?.requires).toEqual(
        Object.keys(creativeDef.manifest.dependencies ?? {}),
      )
    }
  })
})
