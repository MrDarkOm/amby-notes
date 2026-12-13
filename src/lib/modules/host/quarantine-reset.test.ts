import { beforeEach, describe, expect, it } from "vitest"
import { ModuleHost } from "./module-host"
import { QuarantineManager, quarantineManager } from "./safe-mode"
import type { ModuleDefinition } from "./sdk"

function flaky(failures: boolean[]): ModuleDefinition {
  return {
    manifest: {
      formatVersion: 1,
      id: "test.flaky",
      name: "Flaky",
      version: "1.0.0",
      publisher: "Test",
      kind: "official",
      minAppVersion: "0.1.5",
      permissions: [],
    },
    activate: () => {
      if (failures.shift()) throw new Error("boom")
    },
  }
}

describe("A-04: quarantine counts consecutive failures", () => {
  beforeEach(() => {
    quarantineManager.clear()
  })

  it("a successful activation resets the count", async () => {
    const host = new ModuleHost()
    host.registerModule(flaky([true, true, false, true]))
    expect(await host.activateModule("test.flaky", null)).toBe(false)
    expect(await host.activateModule("test.flaky", null)).toBe(false)
    expect(await host.activateModule("test.flaky", null)).toBe(true)
    await host.deactivateModule("test.flaky")
    expect(await host.activateModule("test.flaky", null)).toBe(false)
    expect(quarantineManager.isQuarantined("test.flaky")).toBe(false)
  })

  it("a plugin that keeps failing is quarantined, also in a fresh process", async () => {
    const host = new ModuleHost()
    host.registerModule(flaky([true, true, true]))
    for (let attempt = 0; attempt < 3; attempt++) await host.activateModule("test.flaky", null)
    expect(quarantineManager.isQuarantined("test.flaky")).toBe(true)
    expect(new QuarantineManager().isQuarantined("test.flaky")).toBe(true)
  })
})
