import { beforeEach, describe, expect, it, vi } from "vitest"
import { loadGlobalJSON, saveGlobalJSON } from "@/lib/storage"
import { installBundledPlugin, loadGlobalModulesRegistry } from "./global-registry"
import { MODULES_REGISTRY_FILE } from "./types"

describe("A-05: the registry keeps what a newer build wrote", () => {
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

  it("preserves unknown entry fields, an unknown source and a newer schemaVersion on rewrite", async () => {
    await saveGlobalJSON(MODULES_REGISTRY_FILE, {
      schemaVersion: 7,
      installed: {
        "community.future": {
          id: "community.future",
          version: "2.0.0",
          activeVersion: "2.0.0",
          signatureStatus: "unsigned",
          source: "registry-v2",
          trust: "community",
          installedAt: 5,
          pinned: true,
          channel: "beta",
        },
      },
      uninstalled: [],
    })
    // Any write path (here the built-in restoration + a plugin registration) rewrites the file.
    await installBundledPlugin("amby.creative")
    const loaded = await loadGlobalModulesRegistry()
    expect(loaded.installed["community.future"]?.source).toBe("registry-v2")
    expect(loaded.installed["community.future"]?.needsDownload).toBeUndefined()

    const raw = await loadGlobalJSON<Record<string, unknown>>(MODULES_REGISTRY_FILE, {})
    const entry = (raw.installed as Record<string, Record<string, unknown>>)["community.future"]!
    expect(raw.schemaVersion).toBe(7)
    expect(entry.pinned).toBe(true)
    expect(entry.channel).toBe("beta")
    expect(entry.source).toBe("registry-v2")
  })
})
