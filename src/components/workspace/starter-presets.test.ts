import { describe, expect, it } from "vitest"
import "@/lib/i18n"
import { STANDARD_MODULES, WRITER_MODULES } from "@/lib/modules"
import { findModule } from "./modules"
import { createOwnPreset, ensureOwnPreset, findStarter, STARTER_PRESETS } from "./starter-presets"

describe("starting sets of modules", () => {
  it("offers Minimal, Standard and Writer, falling back to Standard", () => {
    expect(STARTER_PRESETS.map((starter) => starter.id)).toEqual(["minimal", "standard", "writer"])
    expect(findStarter("minimal").modules).toEqual([])
    expect(findStarter("standard").modules).toEqual(STANDARD_MODULES)
    expect(findStarter("writer").modules).toEqual(WRITER_MODULES)
    expect(findStarter("nonsense").id).toBe("standard")
  })

  it("gives the writer the workshop with what it depends on, without graph, AI or drawing", () => {
    const writer = findStarter("writer").modules.map((id) => id.replace("amby.", ""))
    expect(writer).toEqual(
      expect.arrayContaining(["creative", "databases", "templates", "history"]),
    )
    for (const left of ["graph", "ai", "excalidraw", "supernotes"])
      expect(writer).not.toContain(left)
    // Every module named is one the app knows.
    for (const id of writer) expect(findModule(id)).toBeTruthy()
  })
})

describe("a preset of the person's own", () => {
  it("is made with short module ids and preserves explicit layout when provided", () => {
    const own = createOwnPreset(["amby.tags", "tags", "links"], "Mine", 7)
    expect(own).toMatchObject({ id: "custom-7", label: "Mine", builtin: false, layout: [] })
    expect(own.activeModules).toEqual(["tags", "links"])

    const withLayout = createOwnPreset(["amby.tags"], "Mine", 8, {
      layout: [{ defId: "files", side: "left", order: 0 }],
      activeBySide: { left: "files", right: "tags" },
    })
    expect(withLayout.layout).toEqual([{ defId: "files", side: "left", order: 0 }])
    expect(withLayout.activeBySide).toEqual({ left: "files", right: "tags" })
  })

  it("leaves a vault that already runs one of its own presets as it is", () => {
    const mine = createOwnPreset(["tags"], "Mine", 1)
    expect(ensureOwnPreset(mine.id, [mine], ["links"])).toBeNull()
  })

  it("takes the person's preset with the same modules for a vault on a built-in", () => {
    const mine = createOwnPreset(["tags", "links"], "Mine", 1)
    expect(ensureOwnPreset("standard", [mine], ["amby.links", "tags"])).toEqual({
      presets: [mine],
      activeId: mine.id,
      created: false,
    })
  })

  it("makes a new preset instead of reusing one when a custom dock layout must be preserved", () => {
    const mine = createOwnPreset(["tags"], "Mine", 1)
    const customButtons = [{ defId: "tags", side: "right" as const, order: 0 }]
    const result = ensureOwnPreset("standard", [mine], ["tags"], 11, {
      layout: customButtons,
      activeBySide: { left: "files", right: "tags" },
    })
    expect(result).toMatchObject({ activeId: "custom-11", created: true })
    expect(result?.presets[1].layout).toEqual(customButtons)
    expect(result?.presets[1].activeBySide).toEqual({ left: "files", right: "tags" })
  })

  it("makes one from the running modules when none matches", () => {
    const mine = createOwnPreset(["tags"], "Mine", 1)
    const result = ensureOwnPreset("simple", [mine], [], 9)
    expect(result).toMatchObject({ activeId: "custom-9", created: true })
    expect(result?.presets).toHaveLength(2)
    expect(result?.presets[1].activeModules).toEqual([])
  })
})
