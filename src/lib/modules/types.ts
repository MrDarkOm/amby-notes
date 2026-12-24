/**
 * Core types for Amby's Modular Architecture (0.1.5+).
 * See docs/road/modules.md for architectural specifications.
 */

export type ModuleKind = "official" | "community"
export type ModuleStatus = "ready" | "beta" | "preview"

export type ModulePermission =
  | "vault.read"
  | "vault.write"
  | "vault.watch"
  | "workspace.tabs"
  | "workspace.commands"
  | "network"
  | "clipboard.read"
  | "clipboard.write"
  | "external.open"
  | "secrets.use"
  | "background.run"
  | "ai.chat"
  | "dictation"
  | "editor.insert"
  | "ui-panel"
  | "ui-action"
  | "read-notes"
  | "write-notes"
  | "read-vault-meta"
  | "read-databases"
  | "write-databases"

/**
 * What a third-party plugin can be granted: the permissions the host checks today. The same list
 * stands in `src-tauri/src/package_manager/permissions.rs`; each name has a text in `pluginPermissions`.
 */
export const COMMUNITY_PERMISSIONS = [
  "vault.read",
  "vault.write",
  "editor.insert",
  "ai.chat",
  "dictation",
] as const satisfies readonly ModulePermission[]

export interface PluginTokenDeclaration {
  kind: "color" | "length" | "shadow" | "font-family"
  light: string
  dark: string
  description?: string
}

export interface ModuleManifest {
  formatVersion: number
  id: string
  name: string
  version: string
  publisher: string
  kind: ModuleKind
  apiVersion?: number
  minAppVersion: string
  maxAppVersion?: string
  entry?: string
  style?: string
  tokens?: Record<string, PluginTokenDeclaration>
  permissions: ModulePermission[]
  dependencies?: Record<string, string>
  contributions?: {
    fileHandlers?: string[]
    commands?: string[]
    panels?: string[]
    settings?: boolean
    translations?: string[]
  }
  data?: {
    namespace: string
    uninstallPolicy: "preserve" | "purge"
  }
}

export type SignatureStatus = "signed" | "unsigned" | "invalid"
export type PluginTrust = "official" | "community"
export type InstalledModuleSource =
  "builtin" | "catalog" | "sideload" | "zip" | "amby-pkg" | `github:${string}`

export interface InstalledModule {
  id: string
  version: string
  activeVersion: string
  signatureStatus: SignatureStatus
  source: InstalledModuleSource
  trust?: PluginTrust
  name?: string
  author?: string
  description?: string
  authorUrl?: string
  installedAt: number
  lastUsedAt?: number
  /**
   * Set when a plugin was previously registered as bundled (`source: "builtin"`)
   * and now runs in a packaged build where its package must be downloaded first.
   */
  needsDownload?: boolean
}

export const MODULES_REGISTRY_FILE = "modules.json"
export const MODULES_REGISTRY_VERSION = 1

export interface GlobalModulesRegistry {
  schemaVersion: number
  installed: Record<string, InstalledModule>
  uninstalled?: string[]
}

export type ProfileId = "minimal" | "standard" | "custom"

export interface ProfileSnapshot {
  version: string
  catalogRevision: string
  appliedAt: string
  modules: string[]
}

export interface ProfileMetadata {
  version: string
  catalogRevision: string
  estimatedDownloadSizeBytes: number
  estimatedInstalledSizeBytes: number
  permissions: ModulePermission[]
  dependencies: string[]
}

export interface ProfileDefinition {
  id: ProfileId
  labelKey: string
  descriptionKey: string
  defaultModules: string[]
  metadata: ProfileMetadata
}

export interface WorkspaceProfileState {
  id: ProfileId
  catalogRevision?: string
  snapshot?: ProfileSnapshot
}

export interface WorkspaceModuleConfig {
  profile: WorkspaceProfileState
  enabledModules: string[]
  moduleSettings: Record<string, unknown>
}

/** Mapping between short IDs and canonical official IDs. */
export const MODULE_ID_MAP: Record<string, string> = {
  tags: "amby.tags",
  favorites: "amby.favorites",
  databases: "amby.databases",
  history: "amby.history",
  links: "amby.links",
  graph: "amby.graph",
  ai: "amby.ai",
  excalidraw: "amby.excalidraw",
  canvas: "amby.canvas",
  creative: "amby.creative",
  templates: "amby.templates",
  supernotes: "amby.supernotes",
  daily: "amby.daily",
}

/** Built-in app module canonical IDs (ship inside the app; never packaged, downloaded, or removed). */
export const BUILTIN_MODULE_IDS = [
  "amby.tags",
  "amby.favorites",
  "amby.databases",
  "amby.history",
  "amby.links",
  "amby.graph",
  "amby.ai",
  "amby.excalidraw",
  "amby.canvas",
  "amby.supernotes",
  "amby.templates",
  "amby.daily",
] as const

/** Former built-in module IDs kept reserved so legacy packages cannot be staged under them. */
const RETIRED_BUILTIN_MODULE_IDS = ["amby.sync"] as const

const BUILTIN_MODULE_ID_SET: ReadonlySet<string> = new Set(BUILTIN_MODULE_IDS)
const RESERVED_BUILTIN_PACKAGE_ID_SET: ReadonlySet<string> = new Set([
  ...BUILTIN_MODULE_IDS,
  ...RETIRED_BUILTIN_MODULE_IDS,
])

export const REVERSE_MODULE_ID_MAP: Record<string, string> = Object.fromEntries(
  Object.entries(MODULE_ID_MAP).map(([shortId, fullId]) => [fullId, shortId]),
)

export function toCanonicalModuleId(id: string): string {
  return Object.prototype.hasOwnProperty.call(MODULE_ID_MAP, id) ? MODULE_ID_MAP[id] : id
}

export function toShortModuleId(id: string): string {
  return Object.prototype.hasOwnProperty.call(REVERSE_MODULE_ID_MAP, id)
    ? REVERSE_MODULE_ID_MAP[id]
    : id
}

/** Whether the module is built into the application (always installed, never a package). */
export function isBuiltinModuleId(id: string): boolean {
  return BUILTIN_MODULE_ID_SET.has(toCanonicalModuleId(id))
}

/** Whether an ID belongs to a built-in (or retired built-in) module and may never be packaged. */
export function isReservedBuiltinPackageId(id: string): boolean {
  const canonical = id.includes(".") ? toCanonicalModuleId(id) : `amby.${id}`
  return RESERVED_BUILTIN_PACKAGE_ID_SET.has(canonical)
}

/** Whether an ID is reserved by Amby (built-in module or `amby.` prefix) and forbidden for community plugins. */
export function isReservedCommunityPluginId(id: string): boolean {
  if (isReservedBuiltinPackageId(id)) return true
  const lower = id.toLowerCase()
  return lower === "amby" || lower.startsWith("amby.")
}
