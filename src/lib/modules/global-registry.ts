import { findModule } from "@/components/workspace/modules"
import { OFFICIAL_PLUGIN_CATALOG } from "./package-manager/catalog"
import { globalFileMissing, loadGlobalJSON, saveGlobalJSON } from "@/lib/storage"
import { isPackagedPluginInstall } from "./package-manager/controls"
import {
  getNeedsDownloadPluginIds,
  getReadyInstalledModuleIds,
  isInstalledModuleReadyEntry,
} from "./plugin-state"
import { errorType, logger } from "@/lib/logger"
import {
  BUILTIN_MODULE_IDS,
  isBuiltinModuleId,
  MODULES_REGISTRY_FILE,
  MODULES_REGISTRY_VERSION,
  toCanonicalModuleId,
  type GlobalModulesRegistry,
  type InstalledModule,
} from "./types"

const KNOWN_ENTRY_FIELDS = new Set([
  "id",
  "version",
  "activeVersion",
  "signatureStatus",
  "source",
  "trust",
  "name",
  "author",
  "description",
  "authorUrl",
  "installedAt",
  "lastUsedAt",
  "needsDownload",
])

const BUILTIN_MODULES: InstalledModule[] = BUILTIN_MODULE_IDS.map((id) => ({
  id,
  version: "1.0.0",
  activeVersion: "1.0.0",
  signatureStatus: "signed",
  source: "builtin",
  installedAt: 0,
}))

export function createDefaultGlobalRegistry(): GlobalModulesRegistry {
  const installed: Record<string, InstalledModule> = {}
  for (const m of BUILTIN_MODULES) {
    installed[m.id] = { ...m, installedAt: Date.now() }
  }
  return {
    schemaVersion: MODULES_REGISTRY_VERSION,
    installed,
    uninstalled: [],
  }
}

let registryOperationChain: Promise<unknown> = Promise.resolve()

function inRegistryOrder<T>(operation: () => Promise<T>): Promise<T> {
  const next = registryOperationChain.then(operation, operation)
  registryOperationChain = next
  return next
}

export function loadGlobalModulesRegistry(): Promise<GlobalModulesRegistry> {
  return inRegistryOrder(readGlobalModulesRegistry)
}

async function readGlobalModulesRegistry(): Promise<GlobalModulesRegistry> {
  if (await globalFileMissing(MODULES_REGISTRY_FILE)) {
    const defaultRegistry = createDefaultGlobalRegistry()
    await writeGlobalModulesRegistry(defaultRegistry)
    return defaultRegistry
  }

  const raw = await loadGlobalJSON<Partial<GlobalModulesRegistry>>(MODULES_REGISTRY_FILE, {})
  const installed: Record<string, InstalledModule> = {}

  const packaged = isPackagedPluginInstall()
  let migratedPluginNeedsDownload = false

  if (raw && typeof raw.installed === "object" && raw.installed !== null) {
    for (const [id, mod] of Object.entries(raw.installed)) {
      if (mod && typeof mod === "object") {
        const canonicalId = toCanonicalModuleId(id)
        const rawSource = typeof mod.source === "string" ? mod.source : ""
        // A missing source is a legacy bundled entry. A source this build does not know comes
        // from another build: keep it verbatim instead of turning the plugin into a bundled one.
        const source: InstalledModule["source"] = (rawSource ||
          "builtin") as InstalledModule["source"]
        const trust: InstalledModule["trust"] =
          mod.trust === "official" || mod.trust === "community" ? mod.trust : undefined
        const isPlugin = Boolean(findModule(canonicalId)?.plugin) || trust === "community"
        const rawNeedsDownload = mod.needsDownload === true
        const needsDownload =
          packaged && isPlugin && source === "builtin" ? true : rawNeedsDownload ? true : undefined
        if (needsDownload && !rawNeedsDownload) {
          migratedPluginNeedsDownload = true
        }
        const unknownFields = Object.fromEntries(
          Object.entries(mod).filter(([key]) => !KNOWN_ENTRY_FIELDS.has(key)),
        )
        installed[canonicalId] = {
          ...unknownFields,
          id: canonicalId,
          version: typeof mod.version === "string" ? mod.version : "1.0.0",
          activeVersion: typeof mod.activeVersion === "string" ? mod.activeVersion : "1.0.0",
          signatureStatus:
            mod.signatureStatus === "signed" ||
            mod.signatureStatus === "unsigned" ||
            mod.signatureStatus === "invalid"
              ? mod.signatureStatus
              : "signed",
          source,
          ...(trust ? { trust } : {}),
          ...(typeof mod.name === "string" && mod.name.trim() ? { name: mod.name } : {}),
          ...(typeof mod.author === "string" && mod.author.trim() ? { author: mod.author } : {}),
          ...(typeof mod.description === "string" ? { description: mod.description } : {}),
          ...(typeof mod.authorUrl === "string" && mod.authorUrl.trim()
            ? { authorUrl: mod.authorUrl }
            : {}),
          installedAt: typeof mod.installedAt === "number" ? mod.installedAt : Date.now(),
          lastUsedAt: typeof mod.lastUsedAt === "number" ? mod.lastUsedAt : undefined,
          ...(needsDownload ? { needsDownload: true } : {}),
        }
      }
    }
  }

  // Tolerate legacy registries that listed built-in modules in `uninstalled`:
  // built-in modules are always installed, while `uninstalled` is still honoured for plugins.
  const rawUninstalled = Array.isArray(raw?.uninstalled)
    ? raw.uninstalled.map(toCanonicalModuleId)
    : []
  const uninstalled = rawUninstalled.filter((id) => !isBuiltinModuleId(id))

  let missingBuiltinAdded = false
  for (const builtin of BUILTIN_MODULES) {
    if (!installed[builtin.id]) {
      installed[builtin.id] = { ...builtin, installedAt: Date.now() }
      missingBuiltinAdded = true
    }
  }

  const registry: GlobalModulesRegistry = {
    schemaVersion:
      typeof raw?.schemaVersion === "number" ? raw.schemaVersion : MODULES_REGISTRY_VERSION,
    installed,
    uninstalled,
  }

  if (missingBuiltinAdded || migratedPluginNeedsDownload) {
    await writeGlobalModulesRegistry(registry).catch((error: unknown) => {
      // Built-in restoration and legacy plugin migration are re-applied on the next read,
      // so nothing the person chose is lost.
      logger.warn("modules.registry_save_failed", { errorType: errorType(error) })
    })
  }

  return registry
}

export function saveGlobalModulesRegistry(registry: GlobalModulesRegistry): Promise<void> {
  return inRegistryOrder(() => writeGlobalModulesRegistry(registry))
}

/**
 * Read, change and write the registry in one serialized slot. Callers that awaited slow work
 * (disk, IPC, plugin teardown) between a load and a save must use this, so a registry change
 * made meanwhile is not overwritten by their older snapshot.
 */
export function updateGlobalModulesRegistry<T>(
  mutate: (registry: GlobalModulesRegistry) => T,
): Promise<T> {
  return inRegistryOrder(async () => {
    const registry = await readGlobalModulesRegistry()
    const result = mutate(registry)
    await writeGlobalModulesRegistry(registry)
    return result
  })
}

function writeGlobalModulesRegistry(registry: GlobalModulesRegistry): Promise<void> {
  return saveGlobalJSON(MODULES_REGISTRY_FILE, {
    // A file written by a newer build keeps its version.
    schemaVersion: Math.max(registry.schemaVersion ?? 0, MODULES_REGISTRY_VERSION),
    installed: registry.installed,
    uninstalled: registry.uninstalled ?? [],
  })
}

async function setBundledPluginInstalled(id: string, install: boolean): Promise<boolean> {
  const canonicalId = toCanonicalModuleId(id)
  const entry = OFFICIAL_PLUGIN_CATALOG.modules[canonicalId]
  if (!findModule(canonicalId)?.plugin || !entry) return false

  return inRegistryOrder(async () => {
    const registry = await readGlobalModulesRegistry()
    const uninstalled = new Set(registry.uninstalled)
    if (install) {
      registry.installed[canonicalId] ??= {
        id: canonicalId,
        version: entry.latestVersion,
        activeVersion: entry.latestVersion,
        signatureStatus: "signed",
        source: "builtin",
        installedAt: Date.now(),
      }
      uninstalled.delete(canonicalId)
    } else {
      delete registry.installed[canonicalId]
      uninstalled.add(canonicalId)
    }
    registry.uninstalled = [...uninstalled]
    await writeGlobalModulesRegistry(registry)
    return true
  })
}

/** Registers the bundled code without downloading or writing package files. */
export function installBundledPlugin(id: string): Promise<boolean> {
  return setBundledPluginInstalled(id, true)
}

/** Removes the bundled plugin's registration without touching vault files or settings. */
export function uninstallBundledPlugin(id: string): Promise<boolean> {
  return setBundledPluginInstalled(id, false)
}

export async function isModuleInstalled(id: string): Promise<boolean> {
  const canonicalId = toCanonicalModuleId(id)
  if (isBuiltinModuleId(canonicalId)) return true
  const registry = await loadGlobalModulesRegistry()
  if (isInstalledModuleReadyEntry(canonicalId, registry.installed[canonicalId])) return true
  const { listDevCommunityPlugins } = await import("./host/dev-plugin-sources")
  return (await listDevCommunityPlugins()).some((plugin) => plugin.id === canonicalId)
}

export async function getInstalledModuleIds(): Promise<Set<string>> {
  const registry = await loadGlobalModulesRegistry()
  const ready = getReadyInstalledModuleIds(registry)
  const { listDevCommunityPlugins } = await import("./host/dev-plugin-sources")
  for (const { id } of await listDevCommunityPlugins()) ready.add(id)
  return ready
}

export async function getPluginIdsNeedingDownload(): Promise<Set<string>> {
  const registry = await loadGlobalModulesRegistry()
  return getNeedsDownloadPluginIds(registry)
}
