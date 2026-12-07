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
