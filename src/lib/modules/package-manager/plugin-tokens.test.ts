import { describe, expect, it } from "vitest"
import legacyManifest from "../../../../tests/fixtures/legacy-signed-workshop-manifest.json"
import { canonicalManifestBytes, validateManifest, validateSignature } from "./validator"
import type { PackageManifest } from "./types"

const legacy = legacyManifest as PackageManifest

describe("plugin token manifests", () => {
  it("verifies the existing official Workshop signature without a tokens field", async () => {
    expect(new TextDecoder().decode(canonicalManifestBytes(legacy))).not.toContain('"tokens"')
    expect(await validateSignature(legacy)).toBe(true)
  })

  it("sorts names and fields in the signed representation and distinguishes an empty map", async () => {
    const manifest: PackageManifest = {
      ...legacy,
      tokens: {
        radius: { kind: "length", light: "var(--radius-md)", dark: "25%" },
        card: {
          kind: "color",
          light: "var(--color-surface-raised)",
          dark: "#023",
          description: "Card",
        },
      },
    }
    expect(validateManifest(manifest).valid).toBe(true)
    const decode = (value: PackageManifest) =>
      new TextDecoder().decode(canonicalManifestBytes(value))
    expect(decode(manifest)).toContain(
      '"tokens":{"card":{"dark":"#023","description":"Card","kind":"color","light":"var(--color-surface-raised)"},"radius":{"dark":"25%","kind":"length","light":"var(--radius-md)"}}',
    )
    expect(decode({ ...legacy, tokens: {} })).toContain('"tokens":{}')
    expect(await validateSignature(manifest)).toBe(false)
  })

  it.each([
    null,
    [],
    { BadName: { kind: "color", light: "red", dark: "red" } },
    { ["x".repeat(41)]: { kind: "color", light: "red", dark: "red" } },
    Object.fromEntries(
      Array.from({ length: 65 }, (_, i) => [
        `test-${i}`,
        { kind: "color", light: "red", dark: "red" },
      ]),
    ),
    { card: { kind: "duration", light: "2s", dark: "2s" } },
    { card: { kind: "length", light: "var(--font-sans)", dark: "1px" } },
    { card: { kind: "color", light: "red) !important", dark: "red" } },
    { card: { kind: "shadow", light: "0 0 url(test)", dark: "none" } },
  ])("rejects invalid token declarations %#", (tokens) => {
    expect(validateManifest({ ...legacy, tokens }).valid).toBe(false)
  })
})

it("canonicalizes numeric kebab-case names in lexical order", () => {
  const declaration = { kind: "color" as const, light: "red", dark: "blue" }
  const bytes = canonicalManifestBytes({ ...legacy, tokens: { 2: declaration, 10: declaration } })
  expect(new TextDecoder().decode(bytes)).toContain(
    '"tokens":{"10":{"dark":"blue","kind":"color","light":"red"},"2":',
  )
})
