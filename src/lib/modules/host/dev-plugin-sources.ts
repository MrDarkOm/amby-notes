import {
  isReservedCommunityPluginId,
  toCanonicalModuleId,
  type ModuleManifest,
  type PluginTokenDeclaration,
} from "../types"
import type { ModuleDefinition } from "./sdk"

interface DevPluginSource {
  definition: ModuleDefinition
  styleSource: string | null
  tokens?: Record<string, PluginTokenDeclaration>
}

/** Lists local community checkouts for Settings without evaluating their entry modules. */
export async function listDevCommunityPlugins() {
  const { devPlugins } = await import("virtual:amby-dev-plugins")
  return Array.from(devPlugins.values(), ({ metadata }) => metadata).filter(
    ({ id }) => !isReservedCommunityPluginId(id),
  )
}

function isDefinition(candidate: unknown, id: string): candidate is ModuleDefinition {
  if (!candidate || typeof candidate !== "object") return false
  const { manifest, activate, deactivate, dispose } = candidate as Partial<ModuleDefinition>
  if (!manifest || typeof manifest !== "object") return false
  const {
    id: manifestId,
    kind,
    permissions,
    formatVersion,
    name,
    version,
    publisher,
    minAppVersion,
  } = manifest as Partial<ModuleManifest>
  return (
    typeof manifestId === "string" &&
    toCanonicalModuleId(manifestId) === id &&
    (kind === "official" || kind === "community") &&
    typeof formatVersion === "number" &&
    Array.isArray(permissions) &&
    permissions.every((permission) => typeof permission === "string") &&
    typeof name === "string" &&
    typeof version === "string" &&
    typeof publisher === "string" &&
    typeof minAppVersion === "string" &&
    typeof activate === "function" &&
    (deactivate === undefined || typeof deactivate === "function") &&
    (dispose === undefined || typeof dispose === "function")
  )
}

/** Loads the default definition first, then the first valid named export in key order. */
export async function loadDevPluginSource(
  moduleId: string,
  canImport: () => boolean = () => true,
): Promise<DevPluginSource | null> {
  const id = toCanonicalModuleId(moduleId)
  const { devPlugins } = await import("virtual:amby-dev-plugins")
  const source = devPlugins.get(id)
  if (!source || !canImport()) return null

  try {
    const imported = await source.load()
    const definition = [
      imported.default,
      ...Object.keys(imported)
        .sort()
        .map((key) => imported[key]),
    ].find((candidate): candidate is ModuleDefinition => isDefinition(candidate, id))
    if (definition)
      return {
        definition,
        styleSource: source.style.trim() ? source.style : null,
        tokens: source.tokens,
      }
    console.warn(`[amby-dev-plugins] Skipping "${id}": no matching ModuleDefinition export`)
  } catch (error) {
    console.warn(`[amby-dev-plugins] Skipping "${id}": source import failed`, error)
  }
  return null
}
