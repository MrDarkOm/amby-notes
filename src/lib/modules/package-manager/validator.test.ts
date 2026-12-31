import { describe, expect, it } from "vitest"
import corpus from "../../../../tests/fixtures/package-versions.json"
import {
  PLUGIN_API_VERSION,
  canonicalManifestBytes,
  compareSemver,
  validateApiCompatibility,
  validateDependencies,
  validateManifest,
} from "./validator"
import type { PackageManifest } from "./types"

const manifestBase: PackageManifest = {
  formatVersion: 1,
  id: "test.package",
  name: "Test package",
  version: "1.0.0",
  publisher: "Amby",
  kind: "community",
  apiVersion: PLUGIN_API_VERSION,
  minAppVersion: "0.1.5",
  entry: "index.js",
  permissions: [],
  checksums: { "index.js": "00" },
  signature: { keyId: "community", sig: "unsigned" },
}

describe("package SemVer contract", () => {
  it("shares portable module ID rules with the backend", () => {
    for (const id of corpus.validModuleIds) {
      expect(validateManifest({ ...manifestBase, id }).valid, id).toBe(true)
      expect(validateManifest({ ...manifestBase, dependencies: { [id]: "1.0.0" } }).valid, id).toBe(
        true,
      )
    }
    for (const id of corpus.invalidModuleIds) {
      expect(validateManifest({ ...manifestBase, id }).valid, id).toBe(false)
      expect(validateManifest({ ...manifestBase, dependencies: { [id]: "1.0.0" } }).valid, id).toBe(
        false,
      )
    }
  })

  it("does not treat prototype properties as installed dependencies", () => {
    for (const id of ["toString", "constructor"]) {
      const manifest = { ...manifestBase, dependencies: { [id]: "1.0.0" } }
      expect(validateDependencies(manifest, {}).satisfied).toBe(false)
      expect(validateDependencies(manifest, { [id]: { activeVersion: "1.0.0" } }).satisfied).toBe(
        true,
      )
    }
  })

  it("accepts and rejects the shared strict-version corpus", () => {
    for (const version of corpus.validVersions) {
      expect(compareSemver(version, version)).toBe(0)
    }
    for (const version of corpus.invalidVersions) {
      expect(() => compareSemver(version, "1.0.0")).toThrow(/Invalid version/)
    }
  })

  it("orders prereleases and ignores build metadata", () => {
    for (const comparison of corpus.comparisons) {
      expect(compareSemver(comparison.left, comparison.right)).toBe(comparison.order)
    }
  })

  it("keeps exact dependency strings as minimum versions", () => {
    for (const requirement of corpus.minimumRequirements) {
      const manifest = { ...manifestBase, dependencies: { "dep.module": requirement.requirement } }
      for (const version of requirement.satisfiedBy) {
        expect(
          validateDependencies(manifest, { "dep.module": { activeVersion: version } }).satisfied,
        ).toBe(true)
      }
      for (const version of requirement.rejectedBy) {
        expect(
          validateDependencies(manifest, { "dep.module": { activeVersion: version } }).satisfied,
        ).toBe(false)
      }
    }
  })

  it("supports shared explicit ranges and rejects ambiguous requirements", () => {
    for (const requirement of corpus.ranges) {
      const manifest = { ...manifestBase, dependencies: { "dep.module": requirement.requirement } }
      for (const version of requirement.satisfiedBy) {
        expect(
          validateDependencies(manifest, { "dep.module": { activeVersion: version } }).satisfied,
        ).toBe(true)
      }
      for (const version of requirement.rejectedBy) {
        expect(
          validateDependencies(manifest, { "dep.module": { activeVersion: version } }).satisfied,
        ).toBe(false)
      }
    }

    for (const requirement of [...corpus.invalidRequirements, "not-a-range"]) {
      const invalid = { ...manifestBase, dependencies: { "dep.module": requirement } }
      expect(validateManifest(invalid).valid, requirement).toBe(false)
    }
  })

  it("treats a null maxAppVersion from the native staging step as no upper bound", () => {
    // Rust serializes `max_app_version: None` as `null`; a beta app must still install the plugin.
    const staged = {
      ...manifestBase,
      apiVersion: 1,
      minAppVersion: "0.1.10-beta.2",
      maxAppVersion: null,
      dependencies: null,
    } as unknown as PackageManifest
    expect(validateApiCompatibility(staged, "0.1.10-beta.3").compatible).toBe(true)
    expect(validateApiCompatibility(staged, "0.1.10-beta.1").compatible).toBe(false)

    // A beta or Dev build of a version counts as that version when the limit is a final one.
    const final = { ...staged, minAppVersion: "0.1.11" }
    expect(validateApiCompatibility(final, "0.1.11-dev.1").compatible).toBe(true)
    expect(validateApiCompatibility(final, "0.1.11-beta.1").compatible).toBe(true)
    expect(validateApiCompatibility(final, "0.1.10").compatible).toBe(false)
    expect(validateApiCompatibility(final, "0.1.10-dev.9").compatible).toBe(false)
    const upTo = { ...staged, minAppVersion: "0.1.5", maxAppVersion: "0.1.10" }
    expect(validateApiCompatibility(upTo, "0.1.10-beta.2").compatible).toBe(true)
    expect(validateApiCompatibility(upTo, "0.1.11-dev.1").compatible).toBe(false)
    expect(validateManifest(staged, { requireSignature: false }).valid).toBe(true)
  })

  it("validates manifest app bounds with strict SemVer", () => {
    expect(
      validateManifest({ ...manifestBase, version: "1.0.0-beta.1", minAppVersion: "0.1.5" }).valid,
    ).toBe(true)
    expect(
      validateManifest({ ...manifestBase, minAppVersion: "1.0.0", maxAppVersion: "0.9.0" }).valid,
    ).toBe(false)
    expect(
      validateApiCompatibility(
        { ...manifestBase, minAppVersion: "1.0.0-beta.1", maxAppVersion: "1.0.0" },
        "1.0.0-beta.2",
      ).compatible,
    ).toBe(true)
    expect(validateApiCompatibility(manifestBase, "not-a-version").compatible).toBe(false)
    const builds = { ...manifestBase, minAppVersion: "0.1.5+zzz", maxAppVersion: "0.1.5+aaa" }
    expect(validateManifest(builds).valid).toBe(true)
    expect(validateApiCompatibility(builds, "0.1.5").compatible).toBe(true)
    expect(
      validateApiCompatibility({ ...manifestBase, maxAppVersion: "" }, "0.1.5").compatible,
    ).toBe(false)
  })

  it("enforces supported apiVersion for ranges and exact-pin for legacy manifests without apiVersion", () => {
    expect(PLUGIN_API_VERSION).toBe(1)
    expect(validateManifest({ ...manifestBase, apiVersion: 0 }).valid).toBe(false)
    expect(validateManifest({ ...manifestBase, apiVersion: 1.5 }).valid).toBe(false)
    expect(validateManifest({ ...manifestBase, apiVersion: "1" as unknown as number }).valid).toBe(
      false,
    )

    // Supported apiVersion: accepts range with or without maxAppVersion
    expect(
      validateApiCompatibility(
        { ...manifestBase, apiVersion: 1, minAppVersion: "0.1.5", maxAppVersion: undefined },
        "0.1.10",
      ).compatible,
    ).toBe(true)
    expect(
      validateApiCompatibility(
        { ...manifestBase, apiVersion: 1, minAppVersion: "0.1.5", maxAppVersion: "0.1.12" },
        "0.1.10",
      ).compatible,
    ).toBe(true)

    // Unsupported apiVersion: refused even when version matches
    expect(
      validateApiCompatibility(
        { ...manifestBase, apiVersion: 2, minAppVersion: "0.1.10", maxAppVersion: "0.1.10" },
        "0.1.10",
      ).compatible,
    ).toBe(false)

    // Legacy (missing apiVersion): accepted ONLY when min === max === app
    const legacyExact = {
      ...manifestBase,
      apiVersion: undefined,
      minAppVersion: "0.1.10",
      maxAppVersion: "0.1.10",
    }
    expect(validateApiCompatibility(legacyExact, "0.1.10").compatible).toBe(true)
    expect(validateApiCompatibility(legacyExact, "0.1.11").compatible).toBe(false)
    expect(
      validateApiCompatibility(
        {
          ...manifestBase,
          apiVersion: undefined,
          minAppVersion: "0.1.5",
          maxAppVersion: undefined,
        },
        "0.1.10",
      ).compatible,
    ).toBe(false)
    expect(
      validateApiCompatibility(
        { ...manifestBase, apiVersion: undefined, minAppVersion: "0.1.5", maxAppVersion: "0.1.12" },
        "0.1.10",
      ).compatible,
    ).toBe(false)

    // Canonical manifest bytes omit apiVersion for legacy manifests and include it when set
    const legacyText = new TextDecoder().decode(canonicalManifestBytes(legacyExact))
    expect(legacyText).not.toContain('"apiVersion"')
    const v1Text = new TextDecoder().decode(
      canonicalManifestBytes({ ...legacyExact, apiVersion: 1 }),
    )
    expect(v1Text.startsWith('{"apiVersion":1,"checksums":')).toBe(true)
  })
})
