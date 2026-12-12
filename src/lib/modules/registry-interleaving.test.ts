import { beforeEach, describe, expect, it, vi } from "vitest"
import { loadGlobalModulesRegistry, saveGlobalModulesRegistry } from "./global-registry"
import { uninstallModule } from "./package-manager/installer"

const gate = vi.hoisted(() => ({
  release: null as null | (() => void),
  waiting: null as Promise<void> | null,
}))

vi.mock("./host/module-host", async (importOriginal) => {
  const original = await importOriginal<typeof import("./host/module-host")>()
  return {
    ...original,
    moduleHost: {
      ...original.moduleHost,
      disposeInstalledModule: () => gate.waiting ?? Promise.resolve(),
      quarantine: original.moduleHost.quarantine,
    },
  }
})

const plugin = (id: string) => ({
  id,
  version: "1.0.0",
  activeVersion: "1.0.0",
  signatureStatus: "unsigned" as const,
  source: "zip" as const,
  trust: "community" as const,
  installedAt: 1,
})

describe("A-02: registry writes do not lose concurrent updates", () => {
  const store = new Map<string, string>()
  beforeEach(() => {
    store.clear()
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, String(v)),
      removeItem: (k: string) => store.delete(k),
      clear: () => store.clear(),
      get length() {
        return store.size
      },
      key: (i: number) => Array.from(store.keys())[i] ?? null,
    })
  })

  it("keeps a plugin recorded while another plugin is being uninstalled", async () => {
    const registry = await loadGlobalModulesRegistry()
    registry.installed["community.a"] = plugin("community.a")
    await saveGlobalModulesRegistry(registry)

    gate.waiting = new Promise<void>((resolve) => (gate.release = resolve))
    const removal = uninstallModule("community.a")
    await new Promise((resolve) => setTimeout(resolve, 20))

    const current = await loadGlobalModulesRegistry()
    current.installed["community.b"] = plugin("community.b")
    await saveGlobalModulesRegistry(current)

    gate.release?.()
    await removal
    gate.waiting = null

    const after = await loadGlobalModulesRegistry()
    expect(after.installed["community.a"]).toBeUndefined()
    expect(after.installed["community.b"]).toBeDefined()
  })
})
