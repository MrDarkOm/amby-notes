import { errorType, logger } from "@/lib/logger"
import { PluginApiError } from "./plugin-error"

/** `vault`: kept in this vault's folder. `device`: on this computer, for every vault. */
export type PluginSettingsScope = "vault" | "device"
export type PluginSettingsData = Record<string, unknown>

export interface PluginSettingsApi {
  /** What the plugin saved, or an empty object. Check each value: the file can be edited by hand. */
  read: (scope: PluginSettingsScope) => Promise<PluginSettingsData>
  /** Replaces the given keys and keeps the others; `undefined` removes a key. */
  update: (scope: PluginSettingsScope, patch: PluginSettingsData) => Promise<void>
  /** Called after an `update` of this plugin in this window. */
  onChange: (listener: (scope: PluginSettingsScope) => void) => () => void
}

/** What the workspace provides: one plugin's object in each place, changed in a single step. */
export interface PluginSettingsService {
  read: (scope: PluginSettingsScope, moduleId: string) => Promise<unknown>
  update: (
    scope: PluginSettingsScope,
    moduleId: string,
    change: (current: unknown) => PluginSettingsData,
  ) => Promise<void>
}

const MAX_SETTINGS_BYTES = 256 * 1024

function asData(value: unknown): PluginSettingsData {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as PluginSettingsData)
    : {}
}

/** A copy that holds JSON only, so nothing the plugin keeps can change the store behind its back. */
function jsonCopy(value: PluginSettingsData): PluginSettingsData {
  let text: string
  try {
    text = JSON.stringify(value)
  } catch {
    throw new PluginApiError("invalidArgument", "Plugin settings must be plain JSON values")
  }
  if (new TextEncoder().encode(text).length > MAX_SETTINGS_BYTES) {
    throw new PluginApiError("tooLarge", "Plugin settings are limited to 256 KB")
  }
  return JSON.parse(text) as PluginSettingsData
}

interface PluginSettingsGate {
  moduleId: string
  hasVault: boolean
  getService: () => PluginSettingsService | null
  /** Aborted when the plugin is turned off or the vault is closed. */
  lifetime: AbortSignal
}

export function createPluginSettingsApi(gate: PluginSettingsGate): PluginSettingsApi {
  const listeners = new Set<(scope: PluginSettingsScope) => void>()
  gate.lifetime.addEventListener("abort", () => listeners.clear(), { once: true })

  const service = (scope: PluginSettingsScope): PluginSettingsService => {
    if (scope !== "vault" && scope !== "device") {
      throw new PluginApiError("invalidArgument", 'The scope is "vault" or "device"')
    }
    if (gate.lifetime.aborted) throw new PluginApiError("cancelled", "The plugin was turned off")
    const current = gate.getService()
    if (!current || (scope === "vault" && !gate.hasVault)) {
      throw new PluginApiError("unavailable", "Plugin settings are not available here")
    }
    return current
  }
  const run = async <T>(operation: () => Promise<T>): Promise<T> => {
    try {
      return await operation()
    } catch (error) {
      if (error instanceof PluginApiError) throw error
      logger.warn("module_host.plugin_settings_failed", {
        moduleId: gate.moduleId,
        errorType: errorType(error),
      })
      throw new PluginApiError("failed", "Plugin settings could not be read or saved")
    }
  }

  return {
    read: async (scope) => {
      const current = service(scope)
      return run(async () => structuredClone(asData(await current.read(scope, gate.moduleId))))
    },
    update: async (scope, patch) => {
      const current = service(scope)
      if (!patch || typeof patch !== "object" || Array.isArray(patch)) {
        throw new PluginApiError("invalidArgument", "Plugin settings are changed with an object")
      }
      await run(() =>
        current.update(scope, gate.moduleId, (saved) => jsonCopy({ ...asData(saved), ...patch })),
      )
      if (gate.lifetime.aborted) return
      for (const listener of [...listeners]) listener(scope)
    },
    onChange: (listener) => {
      if (!gate.lifetime.aborted) listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}
