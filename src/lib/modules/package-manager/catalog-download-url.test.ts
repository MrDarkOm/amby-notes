import { describe, expect, it } from "vitest"
import { catalogDownloadUrl } from "./catalog"

describe("MOD-05: catalogDownloadUrl", () => {
  it("returns null when the catalog entry or version is absent (no legacy v0.1.4 fallback)", () => {
    expect(catalogDownloadUrl("amby.tags", "1.0.0")).toBeNull()
    expect(catalogDownloadUrl("amby.creative", "9.9.9", null)).toBeNull()
  })

  it("returns the address the catalog entry names for that version", () => {
    const entry = {
      versions: { "1.2.0": { downloadUrl: "https://example.test/plugin.amby-pkg" } },
    } as unknown as Parameters<typeof catalogDownloadUrl>[2]
    expect(catalogDownloadUrl("amby.creative", "1.2.0", entry)).toBe(
      "https://example.test/plugin.amby-pkg",
    )
  })
})

describe("A-01: the bundled fallback names the really published Creative Workshop release", () => {
  it("points at tag 0.0.1 and needs the app version that package declares", async () => {
    const { OFFICIAL_PLUGIN_CATALOG } = await import("./catalog")
    const entry = OFFICIAL_PLUGIN_CATALOG.modules["amby.creative"]!
    expect(entry.latestVersion).toBe("0.0.1")
    expect(entry.versions["0.0.1"]?.downloadUrl).toBe(
      "https://github.com/MrDarkOm/AmbyNotes-CreativeWorkshop/releases/download/0.0.1/amby.creative-0.0.1.amby-pkg",
    )
    expect(entry.manifest?.minAppVersion).toBe("0.1.10-beta.4")
  })
})
