import type { ModuleKind, ModulePermission, PluginTokenDeclaration } from "../types.ts"

export const PACKAGE_FORMAT_VERSION = 1

export interface PackageManifest {
  formatVersion: number
  id: string
  name: string
  version: string
  publisher: string
  kind: ModuleKind
  apiVersion?: number
  minAppVersion: string
  maxAppVersion?: string
  entry: string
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
  checksums: Record<string, string>
  signature: {
    keyId: string
    sig: string
  }
}

export interface PluginRegistryEntry {
  id: string
  name: string
  author: string
  description: string
  repo: string
}

export interface PluginRepoManifest {
  id: string
  name: string
  version: string
  kind?: string
  minAppVersion: string
  maxAppVersion?: string
  apiVersion?: number
  author: string
  description: string
  authorUrl?: string
}

export type PluginVersionsMap = Record<string, string>

export interface SelectedPluginVersion {
  version: string
  minAppVersion: string
  maxAppVersion?: string
  apiVersion?: number
  source: "manifest" | "versions"
}

export interface ResolvedStorePlugin {
  entry: PluginRegistryEntry
  compatibleVersion: SelectedPluginVersion | null
  downloadUrl: string | null
  latestManifest: PluginRepoManifest | null
  offline: boolean
  manifestRejected?: boolean
}

export interface CachedPluginRegistry {
  schemaVersion: 1
  fetchedAt: string
  entries: PluginRegistryEntry[]
}

export interface CatalogModuleVersion {
  version: string
  downloadUrl: string
  downloadSize: number
  installedSize: number
  checksum: string
  minAppVersion: string
  maxAppVersion?: string
}

export interface CatalogModuleEntry {
  id: string
  name: string
  descriptionKey?: string
  publisher: string
  kind: ModuleKind
  latestVersion: string
  versions: Record<string, CatalogModuleVersion>
  manifest: PackageManifest
}

export interface ModuleCatalog {
  catalogRevision: string
  lastUpdated: string
  modules: Record<string, CatalogModuleEntry>
}

export interface StagedPackage {
  stagingId: string
  manifest: PackageManifest
  stagedFiles: Record<string, string>
  stagedAt: number
}

export type InstallErrorCode =
  | "CATALOG_ERROR"
  | "INCOMPATIBLE_VERSION"
  | "UNSATISFIED_DEPENDENCIES"
  | "PATH_TRAVERSAL"
  | "CHECKSUM_MISMATCH"
  | "INVALID_SIGNATURE"
  | "STAGING_FAILED"
  | "PUBLISH_FAILED"
  | "UNINSTALL_FAILED"
  | "INVALID_PACKAGE"
  | "NOT_FOR_AMBY"
  | "RESERVED_ID"
  | "INVALID_ARCHIVE"
  | "INVALID_GITHUB_REPO"
  | "RELEASE_NOT_FOUND"
  | "THIRD_PARTY_DISABLED"
  | "VERSION_NOT_NEWER"
  | "PERMISSIONS_NOT_APPROVED"

export interface InstallResult {
  success: boolean
  moduleId: string
  installedVersion?: string
  previousVersion?: string
  installPath?: string
  error?: string
  errorCode?: InstallErrorCode
}

export interface ModuleUsageInfo {
  moduleId: string
  installedSize: number
  activeVersion: string
  installedVersions: string[]
  enabledInWorkspaces: string[]
}
