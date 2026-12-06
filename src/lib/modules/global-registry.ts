import { findModule } from "@/components/workspace/modules"
import { OFFICIAL_BUILTIN_CATALOG } from "./package-manager/catalog"
import { globalFileMissing, loadGlobalJSON, saveGlobalJSON } from "@/lib/storage"
import {
  isPackagedPluginInstall,
  MODULE_PACKAGE_CONTROLS_ENABLED,
} from "./package-manager/controls"
import {
  getNeedsDownloadPluginIds,
  getReadyInstalledModuleIds,
  isInstalledModuleReadyEntry,
} from "./plugin-state"
import { errorType, logger } from "@/lib/logger"
import {
  MODULES_REGISTRY_FILE,
  MODULES_REGISTRY_VERSION,
  toCanonicalModuleId,
  type GlobalModulesRegistry,
  type InstalledModule,
} from "./types"

const BUILTIN_MODULES: InstalledModule[] = [
  {
    id: "amby.tags",
    version: "1.0.0",
    activeVersion: "1.0.0",
    signatureStatus: "signed",
    source: "builtin",
    installedAt: 0,
  },
  {
    id: "amby.favorites",
    version: "1.0.0",
    activeVersion: "1.0.0",
    signatureStatus: "signed",
    source: "builtin",
    installedAt: 0,
  },
  {
    id: "amby.databases",
    version: "1.0.0",
    activeVersion: "1.0.0",
    signatureStatus: "signed",
    source: "builtin",
    installedAt: 0,
  },
  {
    id: "amby.history",
    version: "1.0.0",
    activeVersion: "1.0.0",
    signatureStatus: "signed",
    source: "builtin",
    installedAt: 0,
  },
  {
    id: "amby.links",
    version: "1.0.0",
    activeVersion: "1.0.0",
    signatureStatus: "signed",
    source: "builtin",
    installedAt: 0,
  },
  {
    id: "amby.graph",
    version: "1.0.0",
    activeVersion: "1.0.0",
    signatureStatus: "signed",
    source: "builtin",
    installedAt: 0,
  },
  {
    id: "amby.ai",
    version: "1.0.0",
    activeVersion: "1.0.0",
    signatureStatus: "signed",
    source: "builtin",
    installedAt: 0,
  },
  {
    id: "amby.excalidraw",
    version: "1.0.0",
    activeVersion: "1.0.0",
    signatureStatus: "signed",
    source: "builtin",
    installedAt: 0,
  },
  {
    id: "amby.canvas",
    version: "1.0.0",
    activeVersion: "1.0.0",
    signatureStatus: "signed",
    source: "builtin",
    installedAt: 0,
  },
  {
    id: "amby.supernotes",
    version: "1.0.0",
    activeVersion: "1.0.0",
    signatureStatus: "signed",
    source: "builtin",
    installedAt: 0,
  },
  {
    id: "amby.templates",
    version: "1.0.0",
    activeVersion: "1.0.0",
    signatureStatus: "signed",
    source: "builtin",
    installedAt: 0,
  },
  {
    id: "amby.daily",
    version: "1.0.0",
    activeVersion: "1.0.0",
    signatureStatus: "signed",
    source: "builtin",
    installedAt: 0,
  },
]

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
        const source =
          mod.source === "builtin" || mod.source === "catalog" || mod.source === "sideload"
            ? mod.source
            : "builtin"
        const isPlugin = Boolean(findModule(canonicalId)?.plugin)
        const rawNeedsDownload = mod.needsDownload === true
        const needsDownload =
          packaged && isPlugin && source === "builtin" ? true : rawNeedsDownload ? true : undefined
        if (needsDownload && !rawNeedsDownload) {
          migratedPluginNeedsDownload = true
        }
        installed[canonicalId] = {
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
          installedAt: typeof mod.installedAt === "number" ? mod.installedAt : Date.now(),
          lastUsedAt: typeof mod.lastUsedAt === "number" ? mod.lastUsedAt : undefined,
          ...(needsDownload ? { needsDownload: true } : {}),
        }
      }
    }
  }

  const uninstalled = Array.isArray(raw?.uninstalled)
    ? raw.uninstalled.map(toCanonicalModuleId)
    : []
  const uninstalledSet = new Set(uninstalled)

  // Ensure built-in modules are registered unless explicitly uninstalled (when that is possible)
  let missingBuiltinAdded = false
  for (const builtin of BUILTIN_MODULES) {
    const keptOut = MODULE_PACKAGE_CONTROLS_ENABLED && uninstalledSet.has(builtin.id)
    if (!installed[builtin.id] && !keptOut) {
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

function writeGlobalModulesRegistry(registry: GlobalModulesRegistry): Promise<void> {
  return saveGlobalJSON(MODULES_REGISTRY_FILE, {
    schemaVersion: MODULES_REGISTRY_VERSION,
    installed: registry.installed,
    uninstalled: registry.uninstalled ?? [],
  })
}

/** Whether the module ships inside the application, so it needs no download to be installed. */
export function isBuiltinModuleId(id: string): boolean {
  const canonicalId = toCanonicalModuleId(id)
  return BUILTIN_MODULES.some((builtin) => builtin.id === canonicalId)
}

/**
 * Installs a module that ships with the application: its code is already bundled, so only the
 * registry changes and nothing is downloaded. Returns false for any other module.
 */
export async function installBuiltinModule(id: string): Promise<boolean> {
  const canonicalId = toCanonicalModuleId(id)
  const builtin = BUILTIN_MODULES.find((module) => module.id === canonicalId)
  if (!builtin) return false
  const registry = await loadGlobalModulesRegistry()
  if (registry.installed[canonicalId]) return true
  registry.installed[canonicalId] = { ...builtin, installedAt: Date.now() }
  registry.uninstalled = (registry.uninstalled ?? []).filter((entry) => entry !== canonicalId)
  await saveGlobalModulesRegistry(registry)
  return true
}

async function setBundledPluginInstalled(id: string, install: boolean): Promise<boolean> {
  const canonicalId = toCanonicalModuleId(id)
  const entry = OFFICIAL_BUILTIN_CATALOG.modules[canonicalId]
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
  const registry = await loadGlobalModulesRegistry()
  const canonicalId = toCanonicalModuleId(id)
  return isInstalledModuleReadyEntry(canonicalId, registry.installed[canonicalId])
}

export async function getInstalledModuleIds(): Promise<Set<string>> {
  const registry = await loadGlobalModulesRegistry()
  return getReadyInstalledModuleIds(registry)
}

export async function getPluginIdsNeedingDownload(): Promise<Set<string>> {
  const registry = await loadGlobalModulesRegistry()
  return getNeedsDownloadPluginIds(registry)
}
