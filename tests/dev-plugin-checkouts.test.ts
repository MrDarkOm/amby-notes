import { mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { resolveDevPluginCheckouts } from "../scripts/dev-plugin-checkouts.mjs"

describe("resolveDevPluginCheckouts", () => {
  let temp: string
  let root: string
  const warn = vi.fn()

  beforeEach(() => {
    temp = realpathSync(mkdtempSync(path.join(os.tmpdir(), "amby-dev-plugins-")))
    root = path.join(temp, "app")
    mkdirSync(root)
    warn.mockClear()
  })

  afterEach(() => rmSync(temp, { recursive: true, force: true }))

  function checkout(dir: string, id: unknown, entry: string, packageJson?: unknown) {
    const absolute = path.resolve(root, dir)
    mkdirSync(path.dirname(path.join(absolute, entry)), { recursive: true })
    writeFileSync(path.join(absolute, "manifest.json"), JSON.stringify({ id }))
    writeFileSync(path.join(absolute, entry), "")
    if (packageJson !== undefined) {
      writeFileSync(path.join(absolute, "package.json"), JSON.stringify(packageJson))
    }
    return { dir: absolute, entry: path.join(absolute, entry) }
  }

  it("reads relative and absolute env paths and uses the manifest IDs and package entries", () => {
    const first = checkout("local", "sample.one", "src/main.tsx")
    const second = checkout("../other", "sample.two", "source/entry.ts", {
      amby: { devEntry: "source/entry.ts" },
    })
    const found = resolveDevPluginCheckouts(
      root,
      { AMBY_DEV_PLUGINS: [" local ", "", second.dir, first.dir].join(path.delimiter) },
      warn,
    )
    expect(found).toEqual([
      { id: "sample.one", ...first },
      { id: "sample.two", ...second },
    ])
    expect(warn).not.toHaveBeenCalled()
  })

  it("uses the Workshop sibling or legacy override and canonicalizes its manifest ID", () => {
    const sibling = checkout("../AmbyNotes-CreativeWorkshop", "creative", "src/creative-module.tsx")
    const override = checkout("legacy", "amby.creative", "src/main.tsx", {
      amby: { devEntry: "src/main.tsx" },
    })
    expect(resolveDevPluginCheckouts(root, {}, warn)).toEqual([{ id: "amby.creative", ...sibling }])
    expect(resolveDevPluginCheckouts(root, { AMBY_CREATIVE_DIR: " legacy " }, warn)).toEqual([
      { id: "amby.creative", ...override },
    ])
    expect(warn).not.toHaveBeenCalled()
  })

  it("finds the Excalidraw sibling too, and lets a named checkout replace it", () => {
    const workshop = checkout(
      "../AmbyNotes-CreativeWorkshop",
      "amby.creative",
      "src/creative-module.tsx",
    )
    const sibling = checkout("../AmbyNotes-Excalidraw", "amby.excalidraw", "src/main.tsx")
    const named = checkout("fork", "amby.excalidraw", "src/main.tsx")
    expect(resolveDevPluginCheckouts(root, {}, warn)).toEqual([
      { id: "amby.creative", ...workshop },
      { id: "amby.excalidraw", ...sibling },
    ])
    expect(resolveDevPluginCheckouts(root, { AMBY_DEV_PLUGINS: "fork" }, warn)).toEqual([
      { id: "amby.excalidraw", ...named },
      { id: "amby.creative", ...workshop },
    ])
    expect(warn).not.toHaveBeenCalled()
  })

  it("warns and skips missing or invalid checkouts while keeping valid ones", () => {
    checkout("invalid-id", 1, "src/main.tsx")
    checkout("invalid-entry", "sample.bad", "src/main.tsx", { amby: { devEntry: 1 } })
    checkout("missing-entry", "sample.missing", "src/other.tsx")
    checkout("outside-entry", "sample.outside", "src/main.tsx", {
      amby: { devEntry: "../good/src/main.tsx" },
    })
    const good = checkout("good", "sample.good", "src/main.tsx")
    checkout("duplicate", "sample.good", "src/main.tsx")
    const found = resolveDevPluginCheckouts(
      root,
      {
        AMBY_DEV_PLUGINS: [
          "missing",
          "invalid-id",
          "invalid-entry",
          "missing-entry",
          "outside-entry",
          "good",
          "duplicate",
        ].join(path.delimiter),
      },
      warn,
    )
    expect(found).toEqual([{ id: "sample.good", ...good }])
    expect(warn).toHaveBeenCalledTimes(6)
  })
})
