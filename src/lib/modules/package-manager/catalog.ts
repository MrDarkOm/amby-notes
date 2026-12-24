import packageJson from "../../../../package.json"
import { errorType, logger } from "@/lib/logger"
import { loadGlobalJSON, saveGlobalJSON } from "@/lib/storage"
import { isReservedBuiltinPackageId, toCanonicalModuleId } from "../types"
import { BUILTIN_PLUGIN_REGISTRY_SNAPSHOT, pluginReleaseDownloadUrl } from "./registry"
import { OFFICIAL_ED25519_KEY_ID, PLUGIN_API_VERSION } from "./validator"
import type { CatalogModuleEntry, ModuleCatalog } from "./types"

const APP_VERSION = packageJson.version

export const MODULE_CATALOG_FILE = "module-catalog.json"
export const CATALOG_REVISION = `2026-12-07-plugins-${APP_VERSION}`

/**
 * Where a plugin package is fetched from: the address its catalog entry names for that version,
 * or `null` when the catalog has no download URL for that version.
 */
export function catalogDownloadUrl(
  _id: string,
  version: string,
  entry?: CatalogModuleEntry | null,
): string | null {
  return entry?.versions[version]?.downloadUrl ?? null
}

function createOfficialPluginEntry(
  id: string,
  name: string,
  version: string,
  permissions: (
    | "vault.read"
    | "vault.write"
    | "workspace.tabs"
    | "network"
    | "clipboard.read"
    | "clipboard.write"
  )[],
  entry: string,
  options: {
    downloadUrl: string
    minAppVersion: string
    maxAppVersion?: string
  },
): CatalogModuleEntry {
  const { downloadUrl, minAppVersion, maxAppVersion } = options
  return {
    id,
    name,
    publisher: "Amby",
    kind: "official",
    latestVersion: version,
    versions: {
      [version]: {
        version,
        downloadUrl,
        downloadSize: 0,
        installedSize: 0,
        checksum: "sha256:official-verified",
        minAppVersion,
        ...(maxAppVersion ? { maxAppVersion } : {}),
      },
    },
    manifest: {
      formatVersion: 1,
      id,
      name,
      version,
      publisher: "Amby",
      kind: "official",
      apiVersion: PLUGIN_API_VERSION,
      minAppVersion,
      ...(maxAppVersion ? { maxAppVersion } : {}),
      entry,
      permissions,
      data: {
        namespace: `.amby/modules/${id}`,
        uninstallPolicy: "preserve",
      },
      checksums: {
        [entry]: "sha256:entry-checksum-placeholder",
      },
      signature: {
        keyId: OFFICIAL_ED25519_KEY_ID,
        sig: `ed25519:${id}-sig`,
      },
    },
  }
}

/** The entry of a plugin from the built-in snapshot, at a version its repository really released. */
function snapshotPluginEntry(
  id: string,
  version: string,
  minAppVersion: string,
): Record<string, CatalogModuleEntry> {
  const snapshot = BUILTIN_PLUGIN_REGISTRY_SNAPSHOT.find((entry) => entry.id === id)!
  return {
    [id]: createOfficialPluginEntry(
      id,
      snapshot.name,
      version,
      ["vault.read", "vault.write"],
      "index.js",
      { downloadUrl: pluginReleaseDownloadUrl(snapshot.repo, id, version)!, minAppVersion },
    ),
  }
}

/**
 * Built-in fallback catalog of downloadable plugins (built-in app modules are never packaged).
 * Online installs resolve versions and release URLs from the remote plugin registry first.
 */
export const OFFICIAL_PLUGIN_CATALOG: ModuleCatalog = {
  catalogRevision: CATALOG_REVISION,
  lastUpdated: "2026-12-07T00:00:00.000Z",
  modules: {
    ...snapshotPluginEntry("amby.creative", "0.0.1", "0.1.10-beta.4"),
    ...snapshotPluginEntry("amby.excalidraw", "1.0.0", "0.1.11"),
  },
}

let catalogWriteChain: Promise<void> = Promise.resolve()

/**
 * Loads the plugin catalog from global app data, seeding or refreshing it with the official
 * plugin catalog when missing or from an older revision. Legacy built-in module entries in a
 * stored catalog file are silently ignored without failing or deleting user files.
 */
export async function loadModuleCatalog(): Promise<ModuleCatalog> {
  let raw: Partial<ModuleCatalog>
  try {
    raw = await loadGlobalJSON<Partial<ModuleCatalog>>(MODULE_CATALOG_FILE, {})
  } catch (error) {
    // Use the built-in catalog if its local cache cannot be read.
    logger.info("modules.catalog_cache_read_failed", { errorType: errorType(error) })
    return OFFICIAL_PLUGIN_CATALOG
  }

  if (!raw || !raw.modules || raw.catalogRevision !== CATALOG_REVISION) {
    try {
      await saveModuleCatalog(OFFICIAL_PLUGIN_CATALOG)
    } catch (error) {
      // The bundled entries are still usable if the local cache cannot be seeded.
      logger.info("modules.catalog_cache_write_failed", { errorType: errorType(error) })
    }
    return OFFICIAL_PLUGIN_CATALOG
  }

  const storedPlugins: Record<string, CatalogModuleEntry> = {}
  for (const [id, entry] of Object.entries(raw.modules)) {
    const canonicalId = toCanonicalModuleId(id)
    if (!isReservedBuiltinPackageId(canonicalId) && entry && typeof entry === "object") {
      storedPlugins[canonicalId] = entry
    }
  }

  return {
    catalogRevision: CATALOG_REVISION,
    lastUpdated: typeof raw.lastUpdated === "string" ? raw.lastUpdated : new Date().toISOString(),
    modules: {
      ...storedPlugins,
      ...OFFICIAL_PLUGIN_CATALOG.modules,
    },
  }
}

/**
 * Persists the plugin catalog to global storage.
 */
export function saveModuleCatalog(catalog: ModuleCatalog): Promise<void> {
  const write = async () => {
    await saveGlobalJSON(MODULE_CATALOG_FILE, catalog)
  }
  const next = catalogWriteChain.then(write, write)
  // The caller handles the write failure, and subsequent writes can still proceed.
  catalogWriteChain = next.catch(() => undefined)
  return next
}

/**
 * Retrieves a catalog entry by plugin id (short or canonical). Built-in modules return null.
 */
export async function getCatalogModule(moduleId: string): Promise<CatalogModuleEntry | null> {
  const canonicalId = toCanonicalModuleId(moduleId)
  if (isReservedBuiltinPackageId(canonicalId)) return null
  const catalog = await loadModuleCatalog()
  return catalog.modules[canonicalId] ?? null
}
