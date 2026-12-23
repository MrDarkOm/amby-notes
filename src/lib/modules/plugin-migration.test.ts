import { beforeEach, describe, expect, it, vi } from "vitest"
import { saveGlobalJSON } from "@/lib/storage"
import { MODULES_REGISTRY_FILE } from "./types"
import {
  getInstalledModuleIds,
  isModuleInstalled,
  loadGlobalModulesRegistry,
  saveGlobalModulesRegistry,
} from "./global-registry"
import {
  getNeedsDownloadPluginIds,
  getPluginInstallState,
  getReadyInstalledModuleIds,
} from "./plugin-state"

const controls = vi.hoisted(() => ({
  packaged: false,
}))

vi.mock("./package-manager/controls", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./package-manager/controls")>()),
  isPackagedPluginInstall: () => controls.packaged,
}))

describe("plugin registry migration for packaged builds", () => {
  const store = new Map<string, string>()

  beforeEach(() => {
    controls.packaged = false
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

  it("marks a legacy builtin Workshop entry as needsDownload in packaged mode without losing metadata", async () => {
    await saveGlobalJSON(MODULES_REGISTRY_FILE, {
      schemaVersion: 1,
      installed: {
        "amby.creative": {
          id: "amby.creative",
          version: "1.0.0",
          activeVersion: "1.0.0",
          signatureStatus: "signed",
          source: "builtin",
          installedAt: 1700000000000,
          lastUsedAt: 1700000005000,
        },
      },
      uninstalled: [],
    })

    controls.packaged = true
    const registry = await loadGlobalModulesRegistry()
    const entry = registry.installed["amby.creative"]

    expect(entry).toMatchObject({
      id: "amby.creative",
      version: "1.0.0",
      activeVersion: "1.0.0",
      signatureStatus: "signed",
      source: "builtin",
      installedAt: 1700000000000,
      lastUsedAt: 1700000005000,
      needsDownload: true,
    })
    expect(getPluginInstallState(registry, "creative", true)).toBe("needs-download")
    expect(getNeedsDownloadPluginIds(registry, true).has("amby.creative")).toBe(true)
    expect(getReadyInstalledModuleIds(registry, true).has("amby.creative")).toBe(false)
    expect(await isModuleInstalled("creative")).toBe(false)
    expect((await getInstalledModuleIds()).has("amby.creative")).toBe(false)
  })

  it("leaves a legacy builtin Workshop entry unchanged and ready in dev mode", async () => {
    await saveGlobalJSON(MODULES_REGISTRY_FILE, {
      schemaVersion: 1,
      installed: {
        "amby.creative": {
          id: "amby.creative",
          version: "1.0.0",
          activeVersion: "1.0.0",
          signatureStatus: "signed",
          source: "builtin",
          installedAt: 123,
        },
      },
      uninstalled: [],
    })

    controls.packaged = false
    const registry = await loadGlobalModulesRegistry()
    const entry = registry.installed["amby.creative"]

    expect(entry?.needsDownload).toBeUndefined()
    expect(getPluginInstallState(registry, "creative", false)).toBe("installed")
    expect(getNeedsDownloadPluginIds(registry, false).size).toBe(0)
    expect(await isModuleInstalled("creative")).toBe(true)
    expect((await getInstalledModuleIds()).has("amby.creative")).toBe(true)
  })

  it("treats a catalog-installed Workshop as ready in packaged mode and tolerates forward/unknown fields", async () => {
    await saveGlobalJSON(MODULES_REGISTRY_FILE, {
      schemaVersion: 2,
      futureTopLevelField: "ignored",
      installed: {
        "amby.creative": {
          id: "amby.creative",
          version: "0.1.10",
          activeVersion: "0.1.10",
          signatureStatus: "signed",
          source: "catalog",
          installedAt: 999,
          unknownFutureField: { nested: true },
        },
      },
      uninstalled: [],
    })

    controls.packaged = true
    const registry = await loadGlobalModulesRegistry()

    expect(registry.installed["amby.creative"]?.needsDownload).toBeUndefined()
    expect(getPluginInstallState(registry, "amby.creative", true)).toBe("installed")
    expect(await isModuleInstalled("amby.creative")).toBe(true)
    expect((await getInstalledModuleIds()).has("amby.creative")).toBe(true)

    // Saving a catalog entry after a needsDownload entry clears needsDownload
    registry.installed["amby.creative"] = {
      id: "amby.creative",
      version: "0.1.11",
      activeVersion: "0.1.11",
      signatureStatus: "signed",
      source: "catalog",
      installedAt: 1000,
    }
    await saveGlobalModulesRegistry(registry)
    const reloaded = await loadGlobalModulesRegistry()
    expect(reloaded.installed["amby.creative"]?.needsDownload).toBeUndefined()
    expect(getPluginInstallState(reloaded, "amby.creative", true)).toBe("installed")
  })
})
