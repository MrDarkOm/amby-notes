// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { VerifiedOfficialModuleBundle } from "@/lib/bindings"
import { useAppNoticesStore } from "@/components/workspace/notices/use-app-notices-store"
import { useNoticeToastStore } from "@/components/workspace/notices/use-notice-toasts-store"
import { sha256Hex } from "../package-manager/validator"
import { TEST_TRUST_ANCHOR, signWithTestKey } from "../package-manager/test-signing"
import { ModuleHost } from "./module-host"
import { QuarantineManager, SafeModeState } from "./safe-mode"
import { SHARED_MODULES_GLOBAL_KEY } from "./shared-modules"
import type { ModuleDefinition } from "./sdk"

const ENTRY_SOURCE = "export const CREATIVE_MODULE_DEFINITION = {};"
const STYLE_SOURCE = ".amby-creative-test { color: inherit; }"

async function signedBundle(opts?: {
  entrySource?: string
  styleSource?: string | null
  kind?: "official" | "community"
  id?: string
  minAppVersion?: string
  maxAppVersion?: string
  tamperEntry?: boolean
}) {
  const entrySource = opts?.entrySource ?? ENTRY_SOURCE
  const styleSource = opts?.styleSource ?? null
  const checksums: Record<string, string> = {
    "index.js": await sha256Hex(entrySource),
  }
  if (styleSource !== null) {
    checksums["style.css"] = await sha256Hex(styleSource)
  }
  const manifest = await signWithTestKey({
    formatVersion: 1,
    id: opts?.id ?? "amby.creative",
    name: "Creative Studio",
    version: "0.1.10",
    publisher: "Amby",
    kind: opts?.kind ?? "official",
    minAppVersion: opts?.minAppVersion ?? "0.1.10",
    maxAppVersion: opts?.maxAppVersion ?? "0.1.10",
    entry: "index.js",
    ...(styleSource !== null ? { style: "style.css" } : {}),
    permissions: ["vault.read", "vault.write"],
    checksums,
  })
  return {
    manifest: {
      formatVersion: manifest.formatVersion,
      id: manifest.id,
      name: manifest.name,
      version: manifest.version,
      publisher: manifest.publisher,
      kind: manifest.kind,
      minAppVersion: manifest.minAppVersion,
      maxAppVersion: manifest.maxAppVersion ?? null,
      entry: manifest.entry,
      style: manifest.style ?? null,
      permissions: manifest.permissions,
      checksums: manifest.checksums,
      signature: manifest.signature,
      dependencies: null,
    },
    entrySource: opts?.tamperEntry ? `${entrySource}\n// tampered` : entrySource,
    styleSource,
  } satisfies VerifiedOfficialModuleBundle
}

function makeCreativeDef(activate: ModuleDefinition["activate"] = vi.fn()): ModuleDefinition {
  return {
    manifest: {
      formatVersion: 1,
      id: "amby.creative",
      name: "Creative Studio",
      version: "0.1.10",
      publisher: "Amby",
      kind: "official",
      minAppVersion: "0.1.10",
      permissions: ["vault.read", "vault.write"],
      dependencies: { "amby.databases": "^1.0.0" },
    },
    activate,
  }
}

beforeEach(() => {
  localStorage.clear()
  useAppNoticesStore.setState({ notices: [] })
  useNoticeToastStore.setState({ toasts: [] })
  document.head.querySelectorAll("style[data-amby-module-style]").forEach((el) => el.remove())
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe("trusted official blob loader in ModuleHost", () => {
  it("verifies bundle, installs shared registry, imports via blob: URL, revokes it, and activates", async () => {
    const bundle = await signedBundle({ styleSource: STYLE_SOURCE })
    const activate = vi.fn()
    const def = makeCreativeDef(activate)

    const createObjectURL = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:amby-test-1")
    const revokeObjectURL = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {})
    const importBlobModule = vi.fn(async (url: string) => {
      expect(url).toBe("blob:amby-test-1")
      expect((globalThis as Record<string, unknown>)[SHARED_MODULES_GLOBAL_KEY]).toBeDefined()
      return { CREATIVE_MODULE_DEFINITION: def }
    })

    const host = new ModuleHost({
      quarantine: new QuarantineManager(),
      safeMode: new SafeModeState(),
      appVersion: "0.1.10",
      trustAnchor: TEST_TRUST_ANCHOR,
      readOfficialBundle: async () => ({ status: "ok", data: bundle }),
      importBlobModule,
    })

    host.registerModule({
      manifest: {
        formatVersion: 1,
        id: "amby.databases",
        name: "Databases",
        version: "1.0.0",
        publisher: "Amby",
        kind: "official",
        minAppVersion: "0.1.5",
        permissions: [],
      },
      activate: vi.fn(),
    })

    await host.syncWithWorkspace(["amby.creative", "amby.databases"], "/vault")

    expect(createObjectURL).toHaveBeenCalledOnce()
    expect(importBlobModule).toHaveBeenCalledWith("blob:amby-test-1")
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:amby-test-1")
    expect(host.isModuleActive("amby.databases")).toBe(true)
    expect(host.isModuleActive("amby.creative")).toBe(true)
    expect(activate).toHaveBeenCalledOnce()
    expect(
      document.head.querySelector('style[data-amby-module-style="amby.creative"]')?.textContent,
    ).toBe(STYLE_SOURCE)
    expect(useAppNoticesStore.getState().notices).toEqual([])

    await host.disposeModule("amby.creative")
    expect(document.head.querySelector('style[data-amby-module-style="amby.creative"]')).toBeNull()
  })

  it("refuses a tampered bundle, marks plugin failed with one warning notice, and does not import", async () => {
    const bundle = await signedBundle({ tamperEntry: true })
    const importBlobModule = vi.fn()

    const host = new ModuleHost({
      quarantine: new QuarantineManager(),
      safeMode: new SafeModeState(),
      appVersion: "0.1.10",
      trustAnchor: TEST_TRUST_ANCHOR,
      readOfficialBundle: async () => ({ status: "ok", data: bundle }),
      importBlobModule,
    })

    const loaded1 = await host.loadInstalledModule("amby.creative")
    const loaded2 = await host.loadInstalledModule("amby.creative")
    expect(loaded1).toBeNull()
    expect(loaded2).toBeNull()
    expect(importBlobModule).not.toHaveBeenCalled()
    expect(host.isModuleFailed("amby.creative")).toBe(true)

    // One notice in Attention (warning), no toast announcement (docs/notices.md §4)
    const notices = useAppNoticesStore.getState().notices
    expect(notices).toHaveLength(1)
    expect(notices[0]).toMatchObject({
      id: "plugin-failed:amby.creative",
      level: "warning",
      titleKey: "notices.app.pluginFailed.title",
      lineKey: "notices.app.pluginFailed.line",
    })
    expect(useNoticeToastStore.getState().toasts).toEqual([])
  })

  it("posts one warning notice when activation throws, without breaking other modules", async () => {
    const bundle = await signedBundle()
    const def = makeCreativeDef(() => {
      throw new Error("Workshop boom")
    })
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:amby-test-2")
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {})

    const host = new ModuleHost({
      quarantine: new QuarantineManager(),
      safeMode: new SafeModeState(),
      appVersion: "0.1.10",
      trustAnchor: TEST_TRUST_ANCHOR,
      readOfficialBundle: async () => ({ status: "ok", data: bundle }),
      importBlobModule: async () => ({ default: def }),
    })

    const dbActivate = vi.fn()
    host.registerModule({
      manifest: {
        formatVersion: 1,
        id: "amby.databases",
        name: "Databases",
        version: "1.0.0",
        publisher: "Amby",
        kind: "official",
        minAppVersion: "0.1.5",
        permissions: [],
      },
      activate: dbActivate,
    })

    await host.syncWithWorkspace(["amby.databases", "amby.creative"], "/vault")
    expect(host.isModuleActive("amby.databases")).toBe(true)
    expect(dbActivate).toHaveBeenCalledOnce()
    expect(host.isModuleActive("amby.creative")).toBe(false)
    expect(host.isModuleFailed("amby.creative")).toBe(true)

    const notices = useAppNoticesStore.getState().notices
    expect(notices).toHaveLength(1)
    expect(notices[0]?.id).toBe("plugin-failed:amby.creative")
    expect(notices[0]?.level).toBe("warning")
  })

  it("skips loading and activating plugins in safe mode", async () => {
    const readOfficialBundle = vi.fn()
    const safeMode = new SafeModeState()
    safeMode.setEnabled(true)

    const host = new ModuleHost({
      quarantine: new QuarantineManager(),
      safeMode,
      appVersion: "0.1.10",
      trustAnchor: TEST_TRUST_ANCHOR,
      readOfficialBundle,
    })

    expect(await host.loadInstalledModule("amby.creative")).toBeNull()
    expect(readOfficialBundle).not.toHaveBeenCalled()

    // Even if registered from source (dev mode), safe mode skips plugin activation
    const activate = vi.fn()
    host.registerModule(makeCreativeDef(activate))
    host.registerModule({
      manifest: {
        formatVersion: 1,
        id: "amby.databases",
        name: "Databases",
        version: "1.0.0",
        publisher: "Amby",
        kind: "official",
        minAppVersion: "0.1.5",
        permissions: [],
      },
      activate: vi.fn(),
    })

    await host.syncWithWorkspace(["amby.databases", "amby.creative"], "/vault")
    expect(host.isModuleActive("amby.databases")).toBe(true)
    expect(host.isModuleActive("amby.creative")).toBe(false)
    expect(activate).not.toHaveBeenCalled()
  })
})
