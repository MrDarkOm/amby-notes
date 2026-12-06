import packageJson from "../../../../package.json"
import { globalFileMissing, loadGlobalJSON, saveGlobalJSON } from "@/lib/storage"
import { isReservedBuiltinPackageId, toCanonicalModuleId } from "../types"
import creativePackageMeta from "./creative-package-meta.json"
import { OFFICIAL_ED25519_KEY_ID } from "./validator"
import type { CatalogModuleEntry, ModuleCatalog } from "./types"

const APP_VERSION = packageJson.version
const CREATIVE_RELEASE_TAG =
  (typeof import.meta !== "undefined" &&
    (import.meta.env as Record<string, string | undefined> | undefined)?.VITE_AMBY_RELEASE_TAG) ||
  `v${APP_VERSION}`

export const MODULE_CATALOG_FILE = "module-catalog.json"
export const CATALOG_REVISION = `2026-12-06-plugins-${APP_VERSION}`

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
  downloadSize: number,
  installedSize: number,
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
        downloadSize,
        installedSize,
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

/** Official catalog of downloadable plugins (built-in app modules are never packaged). */
export const OFFICIAL_PLUGIN_CATALOG: ModuleCatalog = {
  catalogRevision: CATALOG_REVISION,
  lastUpdated: "2026-12-06T00:00:00.000Z",
  modules: {
    "amby.creative": createOfficialPluginEntry(
      "amby.creative",
      "Creative Studio",
      APP_VERSION,
      creativePackageMeta.downloadSize,
      creativePackageMeta.installedSize,
      ["vault.read", "vault.write"],
      "index.js",
      {
        downloadUrl: `https://github.com/MrDarkOm/amby-notes/releases/download/${CREATIVE_RELEASE_TAG}/amby.creative-${APP_VERSION}.amby-pkg`,
        minAppVersion: APP_VERSION,
        maxAppVersion: APP_VERSION,
      },
    ),
  },
}

let catalogWriteChain: Promise<void> = Promise.resolve()

/**
 * Loads the plugin catalog from global app data, seeding or refreshing it with the official
 * plugin catalog when missing or from an older revision. Legacy built-in module entries in a
 * stored catalog file are silently ignored without failing or deleting user files.
 */
export async function loadModuleCatalog(): Promise<ModuleCatalog> {
  if (await globalFileMissing(MODULE_CATALOG_FILE)) {
    await saveModuleCatalog(OFFICIAL_PLUGIN_CATALOG)
    return OFFICIAL_PLUGIN_CATALOG
  }

  const raw = await loadGlobalJSON<Partial<ModuleCatalog>>(MODULE_CATALOG_FILE, {})
  if (!raw || !raw.modules || raw.catalogRevision !== CATALOG_REVISION) {
    await saveModuleCatalog(OFFICIAL_PLUGIN_CATALOG)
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
  catalogWriteChain = next.catch((err) => {
    console.error("Failed to save module catalog:", err)
  })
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
