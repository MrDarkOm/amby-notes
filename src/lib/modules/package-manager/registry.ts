import * as pluginPort from "@/lib/storage/plugin-port"
import { errorType, logger } from "@/lib/logger"
import { isTauri, loadGlobalJSON, saveGlobalJSON } from "@/lib/storage"
import {
  isReservedBuiltinPackageId,
  isReservedCommunityPluginId,
  toCanonicalModuleId,
} from "../types"
import type {
  CachedPluginRegistry,
  InstallErrorCode,
  PluginRegistryEntry,
  PluginRepoManifest,
  PluginVersionsMap,
  ResolvedStorePlugin,
  SelectedPluginVersion,
} from "./types"
import {
  PLUGIN_API_VERSION,
  compareAppVersion,
  compareSemver,
  isStrictSemver,
  isValidPackageModuleId,
} from "./validator"

export const PLUGIN_REGISTRY_REPO = "MrDarkOm/AmbyNotes-Plugins"
export const PLUGIN_REGISTRY_README_URL = "https://github.com/MrDarkOm/AmbyNotes-Plugins#readme"
export const PLUGIN_REGISTRY_CACHE_FILE = "plugin-registry-cache.json"
export const PLUGIN_COMMUNITY_REGISTRY_CACHE_FILE = "plugin-community-registry-cache.json"

/**
 * Built-in offline/first-run fallback registry snapshot.
 * Used only when no cached remote registry exists or when fetching fails.
 */
export const BUILTIN_PLUGIN_REGISTRY_SNAPSHOT: readonly PluginRegistryEntry[] = Object.freeze([
  Object.freeze({
    id: "amby.creative",
    name: "Creative Studio",
    author: "Amby",
    description: "Novel and story writing workspace with scenes, dossiers, and plot tools.",
    repo: "MrDarkOm/AmbyNotes-CreativeWorkshop",
  }),
  Object.freeze({
    id: "amby.excalidraw",
    name: "Excalidraw (modified for Amby)",
    author: "Amby",
    description:
      "Excalidraw, modified for Amby: hand-drawn sketches in .excalidraw files, with cards that show your notes.",
    repo: "MrDarkOm/AmbyNotes-Excalidraw",
  }),
])

const GITHUB_REPO_RE = /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/

/** Validates a GitHub `owner/name` repository identifier against the fixed allow-list grammar. */
export function isValidGithubRepo(repo: string): boolean {
  if (typeof repo !== "string" || repo.length === 0 || repo.length > 200) return false
  if (!GITHUB_REPO_RE.test(repo)) return false
  const parts = repo.split("/")
  if (parts.length !== 2) return false
  const [, name] = parts
  return name !== "." && name !== ".."
}

/**
 * Parses a user-entered GitHub repository reference (`owner/name` or
 * `https://github.com/owner/name`, with optional trailing `/` or `.git`) into canonical `owner/name`.
 */
export function parseGithubRepoInput(raw: string): string | null {
  if (typeof raw !== "string") return null
  const trimmed = raw.trim()
  if (!trimmed) return null

  if (/^https?:\/\//i.test(trimmed)) {
    let parsed: URL
    try {
      parsed = new URL(trimmed)
    } catch {
      // Malformed URL input is rejected by returning null.
      return null
    }
    if (
      parsed.protocol !== "https:" ||
      (parsed.hostname !== "github.com" && parsed.hostname !== "www.github.com") ||
      parsed.port !== "" ||
      parsed.username !== "" ||
      parsed.password !== "" ||
      parsed.search !== "" ||
      parsed.hash !== ""
    ) {
      return null
    }
    const cleanPath = parsed.pathname.replace(/^\/+|\/+$/g, "").replace(/\.git$/i, "")
    return isValidGithubRepo(cleanPath) ? cleanPath : null
  }

  const clean = trimmed.replace(/^\/+|\/+$/g, "").replace(/\.git$/i, "")
  return isValidGithubRepo(clean) ? clean : null
}

/** Builds the canonical GitHub release asset download URL for a plugin version. */
export function pluginReleaseDownloadUrl(repo: string, id: string, version: string): string | null {
  if (!isValidGithubRepo(repo)) return null
  if (!isValidPackageModuleId(id) || isReservedBuiltinPackageId(id)) return null
  if (!isStrictSemver(version)) return null
  return `https://github.com/${repo}/releases/download/${version}/${id}-${version}.amby-pkg`
}

/** Validates that a URL matches the fixed HTTPS GitHub release `.amby-pkg` asset shape. */
export function isValidReleaseDownloadUrl(rawUrl: string): boolean {
  if (typeof rawUrl !== "string") return false
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    // Malformed URL strings are rejected as non-matching release asset URLs.
    return false
  }
  if (
    parsed.protocol !== "https:" ||
    parsed.hostname !== "github.com" ||
    parsed.port !== "" ||
    parsed.username !== "" ||
    parsed.password !== "" ||
    parsed.search !== "" ||
    parsed.hash !== ""
  ) {
    return false
  }
  const segments = parsed.pathname.slice(1).split("/")
  if (segments.length !== 6 || segments[2] !== "releases" || segments[3] !== "download") {
    return false
  }
  const [owner, name, , , version, filename] = segments
  const repo = `${owner}/${name}`
  if (!isValidGithubRepo(repo) || !isStrictSemver(version)) return false
  if (!filename.endsWith(".amby-pkg")) return false
  const stem = filename.slice(0, -".amby-pkg".length)
  const suffix = `-${version}`
  if (!stem.endsWith(suffix)) return false
  const id = stem.slice(0, -suffix.length)
  if (!isValidPackageModuleId(id) || isReservedBuiltinPackageId(id)) return false
  const canonical = pluginReleaseDownloadUrl(repo, id, version)
  return canonical !== null && parsed.href === canonical
}

function sanitizeRegistryEntries(raw: unknown): PluginRegistryEntry[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const entries: PluginRegistryEntry[] = []
  for (const item of raw) {
    if (!item || typeof item !== "object") continue
    const rec = item as Record<string, unknown>
    const rawId = typeof rec.id === "string" ? rec.id.trim() : ""
    const id = toCanonicalModuleId(rawId)
    const name = typeof rec.name === "string" ? rec.name.trim() : ""
    const author = typeof rec.author === "string" ? rec.author.trim() : ""
    const description = typeof rec.description === "string" ? rec.description : ""
    const repo = typeof rec.repo === "string" ? rec.repo.trim() : ""
    if (
      !isValidPackageModuleId(id) ||
      isReservedBuiltinPackageId(id) ||
      !name ||
      !isValidGithubRepo(repo) ||
      seen.has(id)
    ) {
      continue
    }
    seen.add(id)
    entries.push({ id, name, author, description, repo })
  }
  return entries
}

/**
 * Pure version selector: picks the newest plugin version whose compatibility range includes
 * `appVersion` — checks `manifest.json` first, then falls back to `versions.json` for older apps.
 */
export function selectCompatiblePluginVersion(
  appVersion: string,
  manifest: PluginRepoManifest | null | undefined,
  versions: PluginVersionsMap | null | undefined,
  supportedApiVersion: number = PLUGIN_API_VERSION,
): SelectedPluginVersion | null {
  if (!isStrictSemver(appVersion)) return null

  let rejectedManifestVersion: string | null = null
  if (manifest) {
    const manifestValid =
      isStrictSemver(manifest.version) &&
      isStrictSemver(manifest.minAppVersion) &&
      (manifest.maxAppVersion === undefined || isStrictSemver(manifest.maxAppVersion)) &&
      (manifest.maxAppVersion === undefined ||
        compareSemver(manifest.minAppVersion, manifest.maxAppVersion) <= 0)

    if (manifestValid) {
      const apiOk =
        typeof manifest.apiVersion === "number" &&
        Number.isInteger(manifest.apiVersion) &&
        manifest.apiVersion === supportedApiVersion
      const minOk = compareAppVersion(appVersion, manifest.minAppVersion) >= 0
      const maxOk =
        manifest.maxAppVersion === undefined ||
        compareAppVersion(appVersion, manifest.maxAppVersion) <= 0

      if (apiOk && minOk && maxOk) {
        return {
          version: manifest.version,
          minAppVersion: manifest.minAppVersion,
          ...(manifest.maxAppVersion !== undefined
            ? { maxAppVersion: manifest.maxAppVersion }
            : {}),
          apiVersion: manifest.apiVersion,
          source: "manifest",
        }
      }
      rejectedManifestVersion = manifest.version
    }
  }

  if (!versions || typeof versions !== "object") return null

  const compatible: Array<{ version: string; minAppVersion: string }> = []
  for (const [pluginVersion, minAppVersion] of Object.entries(versions)) {
    if (!isStrictSemver(pluginVersion) || !isStrictSemver(minAppVersion)) continue
    if (
      rejectedManifestVersion !== null &&
      compareSemver(pluginVersion, rejectedManifestVersion) === 0
    ) {
      continue
    }
    if (compareAppVersion(appVersion, minAppVersion) >= 0) {
      compatible.push({ version: pluginVersion, minAppVersion })
    }
  }

  if (compatible.length === 0) return null
  compatible.sort((a, b) => compareSemver(b.version, a.version))
  const best = compatible[0]!
  return {
    version: best.version,
    minAppVersion: best.minAppVersion,
    source: "versions",
  }
}

/** True when `candidateVersion` is strictly newer than `installedVersion` by strict SemVer. */
export function isNewerPluginVersion(candidateVersion: string, installedVersion: string): boolean {
  if (!isStrictSemver(candidateVersion) || !isStrictSemver(installedVersion)) return false
  return compareSemver(candidateVersion, installedVersion) > 0
}

let registryCacheWriteChain: Promise<void> = Promise.resolve()

async function readStoredRegistryCache(): Promise<PluginRegistryEntry[] | null> {
  try {
    const raw = await loadGlobalJSON<Partial<CachedPluginRegistry>>(PLUGIN_REGISTRY_CACHE_FILE, {})
    const entries = sanitizeRegistryEntries(raw?.entries)
    return entries.length > 0 ? entries : null
  } catch (error) {
    // Cache read failure falls back to the built-in snapshot without blocking installed plugins.
    logger.info("modules.registry_cache_read_failed", { errorType: errorType(error) })
    return null
  }
}

function writeStoredRegistryCache(entries: PluginRegistryEntry[]): Promise<void> {
  const payload: CachedPluginRegistry = {
    schemaVersion: 1,
    fetchedAt: new Date().toISOString(),
    entries,
  }
  const write = async () => {
    await saveGlobalJSON(PLUGIN_REGISTRY_CACHE_FILE, payload)
  }
  registryCacheWriteChain = registryCacheWriteChain.then(write).catch((error: unknown) => {
    // Keep serving the fresh entries even if they cannot be cached for a future offline launch.
    logger.info("modules.registry_cache_write_failed", { errorType: errorType(error) })
  })
  return registryCacheWriteChain
}

/** Loads the cached plugin registry from global app data, falling back to the built-in snapshot. */
export async function loadCachedPluginRegistry(): Promise<PluginRegistryEntry[]> {
  const cached = await readStoredRegistryCache()
  return cached ?? [...BUILTIN_PLUGIN_REGISTRY_SNAPSHOT]
}

export interface RefreshPluginRegistryOptions {
  fetchRegistry?: () => Promise<PluginRegistryEntry[]>
}

export interface PluginRegistryRefreshResult {
  entries: PluginRegistryEntry[]
  source: "remote" | "cache" | "snapshot"
}

/**
 * Fetches the remote plugin registry through Rust (fixed allow-list), caches it in global app data,
 * and falls back silently to cache or the built-in snapshot when offline or unreachable.
 */
export async function refreshPluginRegistry(
  options?: RefreshPluginRegistryOptions,
): Promise<PluginRegistryRefreshResult> {
  const fetcher =
    options?.fetchRegistry ??
    (isTauri()
      ? async () => {
          const res = await pluginPort.fetchPluginRegistry()
          if (res.status !== "ok") throw new Error(res.error.code)
          return res.data
        }
      : null)

  if (fetcher) {
    try {
      const rawEntries = await fetcher()
      const entries = sanitizeRegistryEntries(rawEntries)
      if (entries.length > 0) {
        await writeStoredRegistryCache(entries)
        return { entries, source: "remote" }
      }
    } catch (error) {
      // Offline/network errors never alarm the user or block installed plugins (docs/notices.md §13).
      logger.info("modules.registry_fetch_failed", { errorType: errorType(error) })
    }
  }

  const cached = await readStoredRegistryCache()
  if (cached) {
    return { entries: cached, source: "cache" }
  }
  return { entries: [...BUILTIN_PLUGIN_REGISTRY_SNAPSHOT], source: "snapshot" }
}

function toCanonicalIdSet(
  ids?: ReadonlySet<string> | readonly string[],
): ReadonlySet<string> | undefined {
  if (!ids) return undefined
  const set = new Set<string>()
  for (const id of ids) {
    set.add(toCanonicalModuleId(id))
  }
  return set
}

function sanitizeCommunityRegistryEntries(
  raw: unknown,
  officialIds?: ReadonlySet<string>,
): PluginRegistryEntry[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const entries: PluginRegistryEntry[] = []
  for (const item of raw) {
    if (!item || typeof item !== "object") continue
    const rec = item as Record<string, unknown>
    const rawId = typeof rec.id === "string" ? rec.id.trim() : ""
    const id = toCanonicalModuleId(rawId)
    const name = typeof rec.name === "string" ? rec.name.trim() : ""
    const author = typeof rec.author === "string" ? rec.author.trim() : ""
    const description = typeof rec.description === "string" ? rec.description : ""
    const repo = typeof rec.repo === "string" ? rec.repo.trim() : ""
    if (
      !isValidPackageModuleId(id) ||
      isReservedCommunityPluginId(id) ||
      officialIds?.has(id) ||
      !name ||
      !isValidGithubRepo(repo) ||
      seen.has(id)
    ) {
      continue
    }
    seen.add(id)
    entries.push({ id, name, author, description, repo })
  }
  return entries
}

let communityRegistryCacheWriteChain: Promise<void> = Promise.resolve()

async function readStoredCommunityRegistryCache(
  officialIds?: ReadonlySet<string>,
): Promise<PluginRegistryEntry[] | null> {
  try {
    const raw = await loadGlobalJSON<Partial<CachedPluginRegistry>>(
      PLUGIN_COMMUNITY_REGISTRY_CACHE_FILE,
      {},
    )
    if (!Array.isArray(raw?.entries)) return null
    return sanitizeCommunityRegistryEntries(raw.entries, officialIds)
  } catch (error) {
    // Community cache read failure falls back to an empty list without blocking installed plugins.
    logger.info("modules.registry_cache_read_failed", { errorType: errorType(error) })
    return null
  }
}

function writeStoredCommunityRegistryCache(entries: PluginRegistryEntry[]): Promise<void> {
  const payload: CachedPluginRegistry = {
    schemaVersion: 1,
    fetchedAt: new Date().toISOString(),
    entries,
  }
  const write = async () => {
    await saveGlobalJSON(PLUGIN_COMMUNITY_REGISTRY_CACHE_FILE, payload)
  }
  communityRegistryCacheWriteChain = communityRegistryCacheWriteChain
    .then(write)
    .catch((error: unknown) => {
      // Keep serving the fresh community entries even if caching fails for a future offline launch.
      logger.info("modules.registry_cache_write_failed", { errorType: errorType(error) })
    })
  return communityRegistryCacheWriteChain
}

/** Loads the cached community plugin registry from global app data, falling back to an empty list. */
export async function loadCachedCommunityPluginRegistry(
  officialIds?: ReadonlySet<string> | readonly string[],
): Promise<PluginRegistryEntry[]> {
  const cached = await readStoredCommunityRegistryCache(toCanonicalIdSet(officialIds))
  return cached ?? []
}

export interface RefreshCommunityPluginRegistryOptions {
  fetchCommunityRegistry?: () => Promise<PluginRegistryEntry[]>
  officialIds?: ReadonlySet<string> | readonly string[]
}

export interface CommunityPluginRegistryRefreshResult {
  entries: PluginRegistryEntry[]
  source: "remote" | "cache" | "empty"
}

/**
 * Fetches the remote community plugin registry through Rust (fixed allow-list), drops reserved
 * IDs and duplicates of official plugins, caches it in global app data, and falls back silently
 * to cache or an empty list when offline or unreachable.
 */
export async function refreshCommunityPluginRegistry(
  options?: RefreshCommunityPluginRegistryOptions,
): Promise<CommunityPluginRegistryRefreshResult> {
  const officialIds = toCanonicalIdSet(options?.officialIds)
  const fetcher =
    options?.fetchCommunityRegistry ??
    (isTauri()
      ? async () => {
          const res = await pluginPort.fetchCommunityPluginRegistry()
          if (res.status !== "ok") throw new Error(res.error.code)
          return res.data
        }
      : null)

  if (fetcher) {
    try {
      const rawEntries = await fetcher()
      const entries = sanitizeCommunityRegistryEntries(rawEntries, officialIds)
      await writeStoredCommunityRegistryCache(entries)
      return { entries, source: "remote" }
    } catch (error) {
      // Offline/network errors never alarm the user or block installed plugins (docs/notices.md §13).
      logger.info("modules.registry_fetch_failed", { errorType: errorType(error) })
    }
  }

  const cached = await readStoredCommunityRegistryCache(officialIds)
  if (cached !== null) {
    return { entries: cached, source: "cache" }
  }
  return { entries: [], source: "empty" }
}

export interface ResolvePluginOptions {
  fetchManifest?: (repo: string) => Promise<PluginRepoManifest>
  fetchVersions?: (repo: string) => Promise<PluginVersionsMap>
  supportedApiVersion?: number
  expectedKind?: "official" | "community"
}

function normalizeRepoManifest(raw: {
  id: string
  name: string
  version: string
  kind?: string | null
  minAppVersion: string
  maxAppVersion?: string | null
  apiVersion?: number | null
  author: string
  description: string
  authorUrl?: string | null
}): PluginRepoManifest {
  return {
    id: raw.id,
    name: raw.name,
    version: raw.version,
    ...(raw.kind ? { kind: raw.kind } : {}),
    minAppVersion: raw.minAppVersion,
    ...(raw.maxAppVersion ? { maxAppVersion: raw.maxAppVersion } : {}),
    ...(typeof raw.apiVersion === "number" ? { apiVersion: raw.apiVersion } : {}),
    author: raw.author,
    description: raw.description,
    ...(raw.authorUrl ? { authorUrl: raw.authorUrl } : {}),
  }
}

/**
 * Resolves the newest compatible version and release asset URL for a registry plugin entry.
 * Checks `manifest.json` first and only fetches `versions.json` when needed for older apps.
 */
export async function resolvePluginForApp(
  entry: PluginRegistryEntry,
  appVersion: string,
  options?: ResolvePluginOptions,
): Promise<ResolvedStorePlugin> {
  const supportedApi = options?.supportedApiVersion ?? PLUGIN_API_VERSION
  const fetchManifest =
    options?.fetchManifest ??
    (isTauri()
      ? async (repo: string) => {
          const res = await pluginPort.fetchPluginManifest(repo)
          if (res.status !== "ok") throw new Error(res.error.code)
          return normalizeRepoManifest(res.data)
        }
      : null)
  const fetchVersions =
    options?.fetchVersions ??
    (isTauri()
      ? async (repo: string) => {
          const res = await pluginPort.fetchPluginVersions(repo)
          if (res.status !== "ok") throw new Error(res.error.code)
          const map: PluginVersionsMap = {}
          for (const [k, v] of Object.entries(res.data)) {
            if (typeof v === "string") map[k] = v
          }
          return map
        }
      : null)

  if (!fetchManifest && !fetchVersions) {
    return {
      entry,
      compatibleVersion: null,
      downloadUrl: null,
      latestManifest: null,
      offline: true,
    }
  }

  let latestManifest: PluginRepoManifest | null = null
  let manifestFailed = false
  let manifestRejected = false
  if (fetchManifest) {
    try {
      const fetched = await fetchManifest(entry.repo)
      const idMatches = toCanonicalModuleId(fetched.id) === toCanonicalModuleId(entry.id)
      const kindMatches =
        !options?.expectedKind ||
        (options.expectedKind === "community"
          ? fetched.kind === "community" && !isReservedCommunityPluginId(fetched.id)
          : fetched.kind === undefined || fetched.kind === "official")
      if (idMatches && kindMatches) {
        latestManifest = fetched
      } else if (options?.expectedKind === "community") {
        manifestRejected = true
      }
    } catch (error) {
      manifestFailed = true
      // Remote metadata failures fall back quietly without interrupting the user.
      logger.info("modules.plugin_metadata_fetch_failed", {
        moduleId: entry.id,
        errorType: errorType(error),
      })
    }
  }

  if (manifestRejected) {
    return {
      entry,
      compatibleVersion: null,
      downloadUrl: null,
      latestManifest: null,
      offline: false,
      manifestRejected: true,
    }
  }

  if (options?.expectedKind === "community" && !latestManifest) {
    return {
      entry,
      compatibleVersion: null,
      downloadUrl: null,
      latestManifest: null,
      offline: manifestFailed,
    }
  }

  const fromManifest = selectCompatiblePluginVersion(appVersion, latestManifest, null, supportedApi)
  if (fromManifest) {
    return {
      entry,
      compatibleVersion: fromManifest,
      downloadUrl: pluginReleaseDownloadUrl(entry.repo, entry.id, fromManifest.version),
      latestManifest,
      offline: false,
    }
  }

  let versions: PluginVersionsMap | null = null
  let versionsFailed = false
  if (fetchVersions) {
    try {
      versions = await fetchVersions(entry.repo)
    } catch (error) {
      versionsFailed = true
      // An unavailable older-version listing leaves the compatibility lookup incomplete.
      logger.info("modules.plugin_metadata_fetch_failed", {
        moduleId: entry.id,
        errorType: errorType(error),
      })
    }
  }

  const selected = selectCompatiblePluginVersion(appVersion, latestManifest, versions, supportedApi)
  const offline = !selected && (manifestFailed || versionsFailed)
  return {
    entry,
    compatibleVersion: selected,
    downloadUrl: selected ? pluginReleaseDownloadUrl(entry.repo, entry.id, selected.version) : null,
    latestManifest,
    offline,
  }
}

export async function loadResolvedStorePlugins(
  appVersion: string,
  options?: RefreshPluginRegistryOptions & ResolvePluginOptions,
): Promise<{ plugins: ResolvedStorePlugin[]; source: "remote" | "cache" | "snapshot" }> {
  const { entries, source } = await refreshPluginRegistry(options)
  const plugins = await Promise.all(
    entries.map((entry) => resolvePluginForApp(entry, appVersion, options)),
  )
  return { plugins, source }
}

export async function loadResolvedCommunityStorePlugins(
  appVersion: string,
  options?: RefreshCommunityPluginRegistryOptions & ResolvePluginOptions,
): Promise<{ plugins: ResolvedStorePlugin[]; source: "remote" | "cache" | "empty" }> {
  const { entries, source } = await refreshCommunityPluginRegistry(options)
  const resolved = await Promise.all(
    entries.map((entry) =>
      resolvePluginForApp(entry, appVersion, {
        ...options,
        expectedKind: "community",
      }),
    ),
  )
  const plugins = resolved.filter((item) => !item.manifestRejected)
  return { plugins, source }
}

export type ResolvedCommunityGithubResult =
  | {
      ok: true
      repo: string
      manifest: PluginRepoManifest
      selectedVersion: SelectedPluginVersion
    }
  | {
      ok: false
      errorCode: InstallErrorCode
      detail: string
    }

/**
 * Resolves a community plugin from any GitHub repository by reusing the Stage-7 Rust metadata
 * fetchers (`manifest.json`, `versions.json`) and pure `selectCompatiblePluginVersion`.
 */
export async function resolveCommunityGithubPlugin(
  rawRepo: string,
  appVersion: string,
  options?: ResolvePluginOptions,
): Promise<ResolvedCommunityGithubResult> {
  const repo = parseGithubRepoInput(rawRepo)
  if (!repo) {
    return {
      ok: false,
      errorCode: "INVALID_GITHUB_REPO",
      detail: "Invalid GitHub repository link",
    }
  }

  const supportedApi = options?.supportedApiVersion ?? PLUGIN_API_VERSION
  const fetchManifest =
    options?.fetchManifest ??
    (isTauri()
      ? async (r: string) => {
          const res = await pluginPort.fetchPluginManifest(r)
          if (res.status !== "ok") throw new Error(res.error.code)
          return normalizeRepoManifest(res.data)
        }
      : null)
  const fetchVersions =
    options?.fetchVersions ??
    (isTauri()
      ? async (r: string) => {
          const res = await pluginPort.fetchPluginVersions(r)
          if (res.status !== "ok") throw new Error(res.error.code)
          const map: PluginVersionsMap = {}
          for (const [k, v] of Object.entries(res.data)) {
            if (typeof v === "string") map[k] = v
          }
          return map
        }
      : null)

  if (!fetchManifest) {
    return {
      ok: false,
      errorCode: "RELEASE_NOT_FOUND",
      detail: "Remote plugin fetch is unavailable outside desktop runtime",
    }
  }

  let manifest: PluginRepoManifest
  try {
    manifest = await fetchManifest(repo)
  } catch (error) {
    // Error details stay in diagnostic logs; the user sees the localized RELEASE_NOT_FOUND text.
    logger.info("modules.plugin_metadata_fetch_failed", {
      errorType: errorType(error),
    })
    return {
      ok: false,
      errorCode: "RELEASE_NOT_FOUND",
      detail: errorType(error),
    }
  }

  if (manifest.apiVersion === undefined || manifest.apiVersion === null) {
    return {
      ok: false,
      errorCode: "NOT_FOR_AMBY",
      detail: "Manifest is missing apiVersion",
    }
  }

  if (!isValidPackageModuleId(manifest.id) || isReservedCommunityPluginId(manifest.id)) {
    return {
      ok: false,
      errorCode: "RESERVED_ID",
      detail: `Reserved or invalid plugin id: ${manifest.id}`,
    }
  }

  const fromManifest = selectCompatiblePluginVersion(appVersion, manifest, null, supportedApi)
  if (fromManifest) {
    return { ok: true, repo, manifest, selectedVersion: fromManifest }
  }

  let versions: PluginVersionsMap | null = null
  if (fetchVersions) {
    try {
      versions = await fetchVersions(repo)
    } catch (error) {
      // Missing versions.json is normal for single-version repos; fall through to incompatibility.
      logger.info("modules.plugin_metadata_fetch_failed", {
        moduleId: manifest.id,
        errorType: errorType(error),
      })
    }
  }

  const selected = selectCompatiblePluginVersion(appVersion, manifest, versions, supportedApi)
  if (!selected) {
    return {
      ok: false,
      errorCode: "INCOMPATIBLE_VERSION",
      detail: `No compatible version of ${manifest.id} for Amby ${appVersion}`,
    }
  }

  return { ok: true, repo, manifest, selectedVersion: selected }
}
