// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { VerifiedCommunityModuleBundle } from "@/lib/bindings"
import { useAppNoticesStore } from "@/components/workspace/notices/use-app-notices-store"
import { sha256Hex } from "../package-manager/validator"
import { ModuleHost } from "./module-host"
import { QuarantineManager, SafeModeState } from "./safe-mode"
import { SHARED_MODULES_GLOBAL_KEY } from "./shared-modules"
import { SecurityPermissionError, type ExtensionApi, type ModuleDefinition } from "./sdk"

const ENTRY_SOURCE = "export default { manifest: { id: 'dev.hello' }, activate() {} };"
const STYLE_SOURCE = ".dev-hello-banner { opacity: 0.9; }"

async function makeCommunityBundle(opts?: {
  id?: string
  entrySource?: string
  styleSource?: string | null
  tamperEntry?: boolean
}): Promise<VerifiedCommunityModuleBundle> {
  const id = opts?.id ?? "dev.hello"
  const entrySource = opts?.entrySource ?? ENTRY_SOURCE
  const styleSource = opts?.styleSource === undefined ? STYLE_SOURCE : opts.styleSource
  const checksums: Record<string, string> = {
    "main.js": await sha256Hex(entrySource),
  }
  if (styleSource !== null) {
    checksums["styles.css"] = await sha256Hex(styleSource)
  }
  return {
    manifest: {
      formatVersion: 1,
      id,
      name: "Hello Community",
      version: "1.0.0",
      publisher: "Dev",
      kind: "community",
      apiVersion: 1,
      minAppVersion: "0.1.10",
      maxAppVersion: null,
      entry: "main.js",
      style: styleSource !== null ? "styles.css" : null,
      permissions: [],
      checksums,
      signature: { keyId: "", sig: "" },
      dependencies: null,
      description: "Demo",
      authorUrl: null,
    },
    entrySource: opts?.tamperEntry ? `${entrySource}\n// tampered` : entrySource,
    styleSource,
    trust: "community",
    source: "zip",
  }
}

function makeDef(
  id: string,
  activate: ModuleDefinition["activate"] = vi.fn(),
  deactivate: ModuleDefinition["deactivate"] = vi.fn(),
): ModuleDefinition {
  return {
    manifest: {
      formatVersion: 1,
      id,
      name: "Hello Community",
      version: "1.0.0",
      publisher: "Dev",
      kind: "community",
      apiVersion: 1,
      minAppVersion: "0.1.10",
      permissions: [],
    },
    activate,
    deactivate,
  }
}

beforeEach(() => {
  localStorage.clear()
  useAppNoticesStore.setState({ notices: [] })
  document.head.querySelectorAll("style[data-amby-module-style]").forEach((el) => el.remove())
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe("community plugin loader and plugin style lifecycle in ModuleHost", () => {
  it("refuses to read or import a community plugin when the global third-party switch is off", async () => {
    const readCommunityBundle = vi.fn()
    const importBlobModule = vi.fn()

    const host = new ModuleHost({
      quarantine: new QuarantineManager(),
      safeMode: new SafeModeState(),
      appVersion: "0.1.10",
      isThirdPartyPluginsEnabled: () => false,
      readCommunityBundle,
      importBlobModule,
    })

    expect(await host.loadInstalledModule("dev.hello")).toBeNull()
    await host.syncWithWorkspace(["dev.hello"], "/vault")
    expect(host.isModuleActive("dev.hello")).toBe(false)
    expect(readCommunityBundle).not.toHaveBeenCalled()
    expect(importBlobModule).not.toHaveBeenCalled()
    expect(document.head.querySelector('style[data-amby-module-style="dev.hello"]')).toBeNull()
    // Staying off is not an error notice.
    expect(useAppNoticesStore.getState().notices).toEqual([])
  })

  it("loads via revoked blob URL with shared modules, injects style on activate, and removes on deactivate/switch-off", async () => {
    const bundle = await makeCommunityBundle()
    const activate = vi.fn()
    const deactivate = vi.fn()
    const def = makeDef("dev.hello", activate, deactivate)

    let thirdPartyOn = true
    const createObjectURL = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:community-1")
    const revokeObjectURL = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {})
    const importBlobModule = vi.fn(async (url: string) => {
      expect(url).toBe("blob:community-1")
      expect((globalThis as Record<string, unknown>)[SHARED_MODULES_GLOBAL_KEY]).toBeDefined()
      return { default: def }
    })

    const host = new ModuleHost({
      quarantine: new QuarantineManager(),
      safeMode: new SafeModeState(),
      appVersion: "0.1.10",
      isThirdPartyPluginsEnabled: () => thirdPartyOn,
      readCommunityBundle: async () => ({ status: "ok", data: bundle }),
      importBlobModule,
    })

    // Built-in module alongside community plugin
    const builtinActivate = vi.fn()
    host.registerModule({
      manifest: {
        formatVersion: 1,
        id: "amby.tags",
        name: "Tags",
        version: "1.0.0",
        publisher: "Amby",
        kind: "official",
        minAppVersion: "0.1.5",
        permissions: [],
      },
      activate: builtinActivate,
    })

    // Loading alone does NOT inject CSS until activation.
    const loaded = await host.loadInstalledModule("dev.hello")
    expect(loaded).toBe(def)
    expect(createObjectURL).toHaveBeenCalledOnce()
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:community-1")
    expect(document.head.querySelector('style[data-amby-module-style="dev.hello"]')).toBeNull()

    // Activation injects the tagged <style> element.
    await host.syncWithWorkspace(["amby.tags", "dev.hello"], "/vault")
    expect(host.isModuleActive("dev.hello")).toBe(true)
    expect(activate).toHaveBeenCalledOnce()
    expect(
      document.head.querySelector('style[data-amby-module-style="dev.hello"]')?.textContent,
    ).toBe(STYLE_SOURCE)

    // Deactivation removes the <style> element; re-activation injects it again.
    await host.deactivateModule("dev.hello")
    expect(deactivate).toHaveBeenCalledTimes(1)
    expect(document.head.querySelector('style[data-amby-module-style="dev.hello"]')).toBeNull()

    await host.activateModule("dev.hello", "/vault")
    expect(
      document.head.querySelector('style[data-amby-module-style="dev.hello"]')?.textContent,
    ).toBe(STYLE_SOURCE)

    // Turning the global switch OFF deactivates & disposes community plugins without touching built-ins.
    thirdPartyOn = false
    await host.syncWithWorkspace(["amby.tags", "dev.hello"], "/vault")
    expect(host.isModuleActive("dev.hello")).toBe(false)
    expect(host.getModuleDefinition("dev.hello")).toBeUndefined()
    expect(document.head.querySelector('style[data-amby-module-style="dev.hello"]')).toBeNull()
    expect(host.isModuleActive("amby.tags")).toBe(true)
  })
})

it("safe mode stops running plugins and starts them again when it is turned off", async () => {
  const bundle = await makeCommunityBundle()
  const def = makeDef("dev.hello")
  const safeMode = new SafeModeState()
  const host = new ModuleHost({
    quarantine: new QuarantineManager(),
    safeMode,
    appVersion: "0.1.10",
    isThirdPartyPluginsEnabled: () => true,
    readCommunityBundle: async () => ({ status: "ok", data: bundle }),
    importBlobModule: vi.fn().mockResolvedValue({ default: def }),
  })

  await host.syncWithWorkspace(["dev.hello"], "/vault")
  expect(host.isModuleActive("dev.hello")).toBe(true)

  safeMode.setEnabled(true)
  await host.syncWithWorkspace(["dev.hello"], "/vault")
  expect(host.isModuleActive("dev.hello")).toBe(false)
  expect(def.deactivate).toHaveBeenCalledOnce()

  safeMode.setEnabled(false)
  await host.syncWithWorkspace(["dev.hello"], "/vault")
  expect(host.isModuleActive("dev.hello")).toBe(true)
  await host.disposeAll()
})

it("keeps a running plugin instance intact when a package refresh is deferred", async () => {
  const bundle = await makeCommunityBundle()
  const original = makeDef("dev.hello")
  const host = new ModuleHost({
    quarantine: new QuarantineManager(),
    safeMode: new SafeModeState(),
    appVersion: "0.1.10",
    isThirdPartyPluginsEnabled: () => true,
    readCommunityBundle: async () => ({ status: "ok", data: bundle }),
    importBlobModule: vi.fn().mockResolvedValue({ default: original }),
  })

  await host.syncWithWorkspace(["dev.hello"], "/vault")
  await host.refreshInstalledModule("dev.hello", { deferActiveReload: true })

  expect(host.getModuleDefinition("dev.hello")).toBe(original)
  expect(host.isModuleActive("dev.hello")).toBe(true)
  expect(original.deactivate).not.toHaveBeenCalled()
  await host.disposeAll()
})

it("replaces a development plugin, cleans up failed activation, and restores the installed plugin on disconnect", async () => {
  const bundle = await makeCommunityBundle()
  const readInstalled = vi.fn(async () => ({ status: "ok" as const, data: bundle }))
  const readDevelopment = vi.fn(async () => ({ status: "ok" as const, data: bundle }))
  const original = makeDef("dev.hello")
  const old = makeDef("dev.hello", (api) => {
    api.commands.register({ id: "old", labelKey: "Old", kind: "action", icon: () => null })
  })
  const broken = makeDef("dev.hello", (api) => {
    api.commands.register({ id: "broken", labelKey: "Broken", kind: "action", icon: () => null })
    throw new Error("build failed")
  })
  const rebuilt = makeDef("dev.hello")
  const importBlobModule = vi
    .fn()
    .mockResolvedValueOnce({ default: original })
    .mockResolvedValueOnce({ default: old })
    .mockResolvedValueOnce({ default: broken })
    .mockResolvedValueOnce({ default: rebuilt })
    .mockResolvedValueOnce({ default: original })
  const revoke = vi.spyOn(URL, "revokeObjectURL")
  const host = new ModuleHost({
    quarantine: new QuarantineManager(),
    safeMode: new SafeModeState(),
    appVersion: "0.1.10",
    isThirdPartyPluginsEnabled: () => true,
    readCommunityBundle: readInstalled,
    importBlobModule,
  })
  const entry = { id: "dev.hello", path: "/plugin/dist", name: "Hello", author: "Dev" }
  const styles = () => document.head.querySelectorAll('style[data-amby-module-style="dev.hello"]')
  await host.syncWithWorkspace(["dev.hello"], "/vault")
  await host.syncDevelopmentPlugins([entry], readDevelopment)
  expect(original.deactivate).toHaveBeenCalledOnce()
  expect(styles()).toHaveLength(1)
  await host.refreshInstalledModule(entry.id)
  await host.disposeInstalledModule(entry.id)
  expect(old.deactivate).not.toHaveBeenCalled()

  await host.syncDevelopmentPlugins([entry], readDevelopment, new Set([entry.id]))
  expect(old.deactivate).toHaveBeenCalledOnce()
  expect(host.commands.getAllCommands()).toHaveLength(0)
  expect(styles()).toHaveLength(0)
  expect(useAppNoticesStore.getState().notices).toHaveLength(1)

  await host.syncDevelopmentPlugins([entry], readDevelopment, new Set([entry.id]))
  expect(styles()).toHaveLength(1)
  expect(useAppNoticesStore.getState().notices).toHaveLength(0)
  expect(revoke).toHaveBeenCalledTimes(4)

  await host.syncDevelopmentPlugins([], readDevelopment)
  expect(readInstalled).toHaveBeenCalledTimes(2)
  expect(host.getModuleDefinition("dev.hello")).toBe(original)
})

it("checks development overrides before the first workspace activation and follows the third-party gate", async () => {
  const bundle = await makeCommunityBundle()
  const readInstalled = vi.fn(async () => ({ status: "ok" as const, data: bundle }))
  const readDevelopment = vi.fn(async () => ({ status: "ok" as const, data: bundle }))
  const development = makeDef("dev.hello")
  const host = new ModuleHost({
    quarantine: new QuarantineManager(),
    safeMode: new SafeModeState(),
    appVersion: "0.1.10",
    readCommunityBundle: readInstalled,
    importBlobModule: async () => ({ default: development }),
  })

  const entry = { id: "dev.hello", path: "/plugin/dist", name: "Hello", author: "Dev" }
  await host.syncDevelopmentPlugins([entry], readDevelopment)
  await host.syncWithWorkspace([entry.id], "/vault")
  expect(readDevelopment).not.toHaveBeenCalled()
  expect(readInstalled).not.toHaveBeenCalled()

  host.setThirdPartyPluginsEnabled(true)
  await host.syncWithWorkspace([entry.id], "/vault")
  expect(development.activate).toHaveBeenCalledOnce()
  expect(readInstalled).not.toHaveBeenCalled()

  host.setThirdPartyPluginsEnabled(false)
  await host.syncWithWorkspace([entry.id], "/vault")
  expect(development.deactivate).toHaveBeenCalledOnce()
  expect(host.getModuleDefinition(entry.id)).toBeUndefined()
})

it("grants the permissions of the verified package, not those the plugin's own code claims", async () => {
  const bundle = await makeCommunityBundle()
  bundle.manifest.permissions = ["ai.chat"]
  let api: ExtensionApi | undefined
  const def = makeDef("dev.hello", (given) => {
    api = given
  })
  def.manifest.permissions = ["vault.read", "vault.write"]
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:community-rights")
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {})
  const host = new ModuleHost({
    quarantine: new QuarantineManager(),
    safeMode: new SafeModeState(),
    appVersion: "0.1.10",
    isThirdPartyPluginsEnabled: () => true,
    readCommunityBundle: async () => ({ status: "ok", data: bundle }),
    importBlobModule: async () => ({ default: def }),
  })

  await host.syncWithWorkspace(["dev.hello"], "/vault")
  expect(api?.hasPermission("ai.chat")).toBe(true)
  expect(api?.hasPermission("vault.read")).toBe(false)
  await expect(api?.readFile("Note.md")).rejects.toBeInstanceOf(SecurityPermissionError)
})
