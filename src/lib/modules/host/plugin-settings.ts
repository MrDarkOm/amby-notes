import { errorType, logger } from "@/lib/logger"
import { PluginApiError } from "./plugin-error"

/** `vault`: kept in this vault's folder. `device`: on this computer, for every vault. */
export type PluginSettingsScope = "vault" | "device"
export type PluginSettingsData = Record<string, unknown>

interface PluginSettingFieldBase {
  key: string
  /** A translation key of the plugin's resources, or the text itself. */
  label: string
  /** The heading the field is shown under, resolved like the label. */
  section?: string
  /** A second line under the label, resolved like the label. */
  description?: string
  /** Where the value is kept; "vault" when left out. */
  scope?: PluginSettingsScope
}

/** One setting that Amby draws and saves for the plugin. */
export type PluginSettingField = PluginSettingFieldBase &
  (
    | { type: "toggle"; default: boolean }
    | { type: "select"; default: string; options: readonly { value: string; label: string }[] }
    | { type: "number"; default: number; min?: number; max?: number; step?: number }
    | { type: "text"; default: string; placeholder?: string }
  )

export interface PluginSettingsApi {
  /** What the plugin saved, or an empty object. Check each value: the file can be edited by hand. */
  read: (scope: PluginSettingsScope) => Promise<PluginSettingsData>
  /** Replaces the given keys and keeps the others; `undefined` removes a key. */
  update: (scope: PluginSettingsScope, patch: PluginSettingsData) => Promise<void>
  /** The value of every declared field: the saved one if it fits the field, else its default. */
  values: (fields: readonly PluginSettingField[]) => Promise<PluginSettingsData>
  /** Called after an `update` of this plugin in this window, from its code or from Settings. */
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

export function fitsSettingField(field: PluginSettingField, value: unknown): boolean {
  switch (field.type) {
    case "toggle":
      return typeof value === "boolean"
    case "text":
      return typeof value === "string"
    case "select":
      return field.options.some((option) => option.value === value)
    case "number":
      return (
        typeof value === "number" &&
        Number.isFinite(value) &&
        value >= (field.min ?? -Infinity) &&
        value <= (field.max ?? Infinity)
      )
    default:
      return false
  }
}

/** Declarations come from plugin code: one that cannot be drawn is left out. */
export function validSettingFields(fields: unknown): PluginSettingField[] {
  if (!Array.isArray(fields)) return []
  const keys = new Set<string>()
  return (fields as PluginSettingField[]).filter((field) => {
    if (!field || typeof field.key !== "string" || !field.key || keys.has(field.key)) return false
    if (typeof field.label !== "string" || !field.label) return false
    if (field.scope !== undefined && field.scope !== "vault" && field.scope !== "device") {
      return false
    }
    if (
      field.type === "select" &&
      (!Array.isArray(field.options) ||
        !field.options.every(
          (option) =>
            option !== null &&
            typeof option === "object" &&
            typeof option.value === "string" &&
            typeof option.label === "string",
        ))
    ) {
      return false
    }
    if (field.type === "number") {
      if (
        field.min !== undefined &&
        (typeof field.min !== "number" || !Number.isFinite(field.min))
      ) {
        return false
      }
      if (
        field.max !== undefined &&
        (typeof field.max !== "number" || !Number.isFinite(field.max))
      ) {
        return false
      }
      if (
        field.step !== undefined &&
        (typeof field.step !== "number" || !Number.isFinite(field.step))
      ) {
        return false
      }
      if ((field.min ?? -Infinity) > (field.max ?? Infinity)) return false
    }
    if (!fitsSettingField(field, field.default)) return false
    keys.add(field.key)
    return true
  })
}

/** One plugin may hold several objects: its own and the one the Settings screen writes through. */
const changeListeners = new Map<string, Set<(scope: PluginSettingsScope) => void>>()

interface PluginSettingsGate {
  moduleId: string
  hasVault: boolean
  getService: () => PluginSettingsService | null
  /** Aborted when the plugin is turned off or the vault is closed. */
  lifetime: AbortSignal
}

export function createPluginSettingsApi(gate: PluginSettingsGate): PluginSettingsApi {
  const own = new Set<(scope: PluginSettingsScope) => void>()
  const listeners = () => {
    let all = changeListeners.get(gate.moduleId)
    if (!all) changeListeners.set(gate.moduleId, (all = new Set()))
    return all
  }
  const drop = (listener: (scope: PluginSettingsScope) => void) => {
    own.delete(listener)
    listeners().delete(listener)
  }
  gate.lifetime.addEventListener("abort", () => own.forEach(drop), { once: true })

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

  const read = async (scope: PluginSettingsScope) => {
    const current = service(scope)
    return run(async () => structuredClone(asData(await current.read(scope, gate.moduleId))))
  }

  return {
    read,
    values: async (fields) => {
      const declared = validSettingFields(fields)
      const saved: Partial<Record<PluginSettingsScope, PluginSettingsData>> = {}
      for (const field of declared) {
        const scope = field.scope ?? "vault"
        saved[scope] ??= await read(scope)
      }
      return Object.fromEntries(
        declared.map((field) => {
          const value = saved[field.scope ?? "vault"]?.[field.key]
          return [field.key, fitsSettingField(field, value) ? value : field.default]
        }),
      )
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
      for (const listener of [...listeners()]) listener(scope)
    },
    onChange: (listener) => {
      if (!gate.lifetime.aborted) {
        own.add(listener)
        listeners().add(listener)
      }
      return () => drop(listener)
    },
  }
}
