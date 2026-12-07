import { beforeEach, describe, expect, it, vi } from "vitest"

import { loadGlobalModulesRegistry, uninstallModule } from "./index"

import {
  installBundledPlugin,
  saveGlobalModulesRegistry,
  uninstallBundledPlugin,
} from "./global-registry"

describe("built-in modules and plugin registry state", () => {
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

  it("refuses to uninstall built-in modules and keeps them installed", async () => {
    const result = await uninstallModule("amby.ai")
    expect(result.success).toBe(false)
    expect(result.errorCode).toBe("UNINSTALL_FAILED")

    const registry = await loadGlobalModulesRegistry()
    expect(registry.installed["amby.ai"]?.source).toBe("builtin")
  })

  it("tolerates an old modules.json with built-in modules in uninstalled while still honouring uninstalled plugins", async () => {
    await saveGlobalModulesRegistry({
      schemaVersion: 1,
      installed: {
        "amby.tags": {
          id: "amby.tags",
          version: "1.0.0",
          activeVersion: "1.0.0",
          signatureStatus: "signed",
          source: "builtin",
          installedAt: 100,
        },
      },
      uninstalled: ["amby.ai", "amby.excalidraw", "amby.creative"],
    })

    const registry = await loadGlobalModulesRegistry()
    // Built-in modules are always installed; legacy uninstalled entries for them are ignored.
    expect(registry.installed["amby.ai"]?.source).toBe("builtin")
    expect(registry.installed["amby.excalidraw"]?.source).toBe("builtin")
    expect(registry.uninstalled).not.toContain("amby.ai")
    expect(registry.uninstalled).not.toContain("amby.excalidraw")
    // Plugins in uninstalled are still honoured.
    expect(registry.installed["amby.creative"]).toBeUndefined()
    expect(registry.uninstalled).toContain("amby.creative")
  })

  it("does not install the Workshop in a fresh registry", async () => {
    expect((await loadGlobalModulesRegistry()).installed["amby.creative"]).toBeUndefined()
  })

  it("keeps the existing Workshop installation and its metadata", async () => {
    const registry = await loadGlobalModulesRegistry()
    const workshop = {
      id: "amby.creative",
      version: "1.0.0",
      activeVersion: "1.0.0",
      source: "builtin",
      signatureStatus: "signed",
      installedAt: 123,
    } as const
    registry.installed[workshop.id] = workshop
    await saveGlobalModulesRegistry(registry)
    expect((await loadGlobalModulesRegistry()).installed[workshop.id]).toMatchObject(workshop)
  })

  it("keeps the Workshop removed and clears the marker on reinstall", async () => {
    await installBundledPlugin("creative")
    await uninstallBundledPlugin("amby.creative")
    const removed = await loadGlobalModulesRegistry()
    expect(removed.installed["amby.creative"]).toBeUndefined()
    expect(removed.uninstalled).toContain("amby.creative")
    await installBundledPlugin("amby.creative")
    const reinstalled = await loadGlobalModulesRegistry()
    expect(reinstalled.installed["amby.creative"]).toBeDefined()
    expect(reinstalled.uninstalled).not.toContain("amby.creative")
  })
})
