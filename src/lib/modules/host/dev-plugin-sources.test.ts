import { afterEach, describe, expect, it, vi } from "vitest"
import { listDevCommunityPlugins, loadDevPluginSource } from "./dev-plugin-sources"
import type { ModuleDefinition } from "./sdk"

const devPlugins = vi.hoisted(() => new Map())
vi.mock("virtual:amby-dev-plugins", () => ({ devPlugins }))

const definition: ModuleDefinition = {
  manifest: {
    formatVersion: 1,
    id: "sample.checkout",
    name: "Sample",
    publisher: "Sample",
    version: "1.0.0",
    minAppVersion: "0.1.5",
    kind: "community",
    permissions: [],
  },
  activate: vi.fn(),
}

describe("development plugin sources", () => {
  afterEach(() => {
    devPlugins.clear()
    vi.restoreAllMocks()
  })

  it("lists configured community plugins without importing their entries", async () => {
    const load = vi.fn()
    const metadata = { id: definition.manifest.id, name: "Sample" }
    devPlugins.set(metadata.id, { metadata, load })
    devPlugins.set("amby.creative", { metadata: { id: "amby.creative" }, load })
    expect(await listDevCommunityPlugins()).toEqual([metadata])
    expect(load).not.toHaveBeenCalled()
  })

  it("prefers a valid default export and otherwise selects a valid named export in key order", async () => {
    const anotherDefinition = { ...definition, activate: vi.fn() }
    const load = vi.fn().mockResolvedValue({
      Z_PLUGIN: anotherDefinition,
      A_PLUGIN: definition,
      default: null,
    })
    const style = ".sample {}"
    devPlugins.set(definition.manifest.id, { load, style })
    expect(await loadDevPluginSource(definition.manifest.id)).toEqual({
      definition,
      styleSource: style,
    })

    load.mockResolvedValue({ default: anotherDefinition, A_PLUGIN: definition })
    expect((await loadDevPluginSource(definition.manifest.id))?.definition).toBe(anotherDefinition)
  })

  it("warns and skips an entry without a matching definition or with a failed import", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const load = vi.fn().mockResolvedValue({ default: { ...definition, manifest: null } })
    devPlugins.set(definition.manifest.id, { load, style: "" })
    expect(await loadDevPluginSource(definition.manifest.id)).toBeNull()
    load.mockRejectedValue(new Error("entry failed"))
    expect(await loadDevPluginSource(definition.manifest.id)).toBeNull()
    expect(warn).toHaveBeenCalledTimes(2)
  })
})
