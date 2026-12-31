import { getCurrentWindow } from "@tauri-apps/api/window"
import { isWebTabPlatformSupported } from "@/lib/platform"
import { isTauri } from "@/lib/storage"
import type { PanelId } from "./host/panel-types"

function isWebTabHostSupported(): boolean {
  if (!isTauri() || !isWebTabPlatformSupported()) return false
  try {
    return getCurrentWindow().label === "main"
  } catch {
    return false
  }
}

/** Core workspace tools are always present and therefore are not modules. */
export const BASE_DEF_IDS = new Set([
  "files",
  "search",
  "archive",
  "info",
  "attachments",
  "refresh",
])

/**
 * A capability a module declares it needs. Today these are advisory and
 * enforced in-process; the same manifest is what a WASM/dynamic-lib sandbox
 * would gate against in a later phase, so modules declare them from day one.
 */
export type ModulePermission =
  | "read-notes"
  | "write-notes"
  | "read-vault-meta"
  | "read-databases"
  | "write-databases"
  | "ui-panel"
  | "ui-action"
  | "network"
  | "secrets.use"

export interface ModuleManifest {
  permissions: ModulePermission[]
  dependencies?: Record<string, string>
}

/** Narrow context handed to lifecycle hooks — widened as modules need more. */
export interface ModuleContext {
  vault: string | null
}

export interface ModuleDef {
  id: string
  labelKey: string
  descriptionKey: string
  /** Preview modules are visible in the catalogue but cannot be enabled yet. */
  status: "ready" | "beta" | "preview"
  /** Ready, but left out of the Standard preset: the user turns it on in Settings → Modules. */
  optIn?: boolean
  /** Optional host support check (e.g. desktop OS / main window). Hidden in Settings when false. */
  isSupported?: () => boolean
  /** A bundled feature that must be installed before it can be enabled. */
  plugin?: true
  manifest: ModuleManifest
  /** Panels (from panel-registry) this module contributes to the activity bar. */
  panels?: PanelId[]
  /** Action ids this module contributes. */
  actions?: string[]
  /** Flush pending work before the module is committed as disabled. */
  prepareDeactivate?: (ctx: ModuleContext) => void | Promise<void>
  onActivate?: (ctx: ModuleContext) => void
  onDeactivate?: (ctx: ModuleContext) => void
}

export interface ModuleAvailability {
  databasesV1: boolean
}

export const DEFAULT_MODULE_AVAILABILITY: ModuleAvailability = {
  databasesV1: false,
}

/** Database layer creation uses the durable DB-10 creator, not Metadata.md. */
export const DATABASE_LAYER_CREATION_AVAILABLE = true

/**
 * The bundled modules and plugins. Each wraps one of the existing panels/actions; this is
 * the seam the Preset Engine and (later) third-party plugins slot into.
 */
export const MODULE_REGISTRY: ModuleDef[] = [
  {
    id: "tags",
    labelKey: "settings.modules.tags",
    descriptionKey: "settings.modules.descriptions.tags",
    status: "ready",
    manifest: { permissions: ["ui-panel", "read-notes"] },
    panels: ["tags"],
  },
  {
    id: "favorites",
    labelKey: "settings.modules.favorites",
    descriptionKey: "settings.modules.descriptions.favorites",
    status: "ready",
    manifest: { permissions: ["ui-panel", "read-vault-meta"] },
    panels: ["favorites"],
  },
  {
    id: "databases",
    labelKey: "settings.modules.databases",
    descriptionKey: "settings.modules.descriptions.databases",
    status: "beta",
    manifest: { permissions: ["ui-panel", "read-databases", "write-databases"] },
    panels: ["databases"],
  },
  {
    id: "history",
    labelKey: "settings.modules.history",
    descriptionKey: "settings.modules.descriptions.history",
    status: "ready",
    manifest: { permissions: ["ui-panel"] },
    panels: ["history"],
  },
  {
    id: "links",
    labelKey: "settings.modules.links",
    descriptionKey: "settings.modules.descriptions.links",
    status: "ready",
    manifest: { permissions: ["ui-panel", "read-vault-meta"] },
    panels: ["links"],
  },
  {
    id: "graph",
    labelKey: "settings.modules.graph",
    descriptionKey: "settings.modules.descriptions.graph",
    status: "ready",
    manifest: { permissions: ["ui-action", "read-vault-meta"] },
    actions: ["network"],
  },
  {
    id: "ai",
    labelKey: "settings.modules.ai",
    descriptionKey: "settings.modules.descriptions.ai",
    status: "ready",
    manifest: { permissions: ["ui-panel", "read-notes", "write-notes"] },
    panels: ["ai"],
  },
  {
    id: "canvas",
    labelKey: "settings.modules.canvas",
    descriptionKey: "settings.modules.descriptions.canvas",
    status: "beta",
    manifest: { permissions: ["ui-panel", "read-notes", "write-notes"] },
  },
  {
    id: "supernotes",
    labelKey: "settings.modules.supernotes",
    descriptionKey: "settings.modules.descriptions.supernotes",
    status: "ready",
    manifest: { permissions: ["read-notes", "write-notes"] },
  },
  {
    id: "templates",
    labelKey: "settings.modules.templates",
    descriptionKey: "settings.modules.descriptions.templates",
    status: "ready",
    manifest: { permissions: ["read-notes", "write-notes"] },
  },
  {
    id: "daily",
    labelKey: "settings.modules.daily",
    descriptionKey: "settings.modules.descriptions.daily",
    status: "ready",
    optIn: true,
    manifest: { permissions: ["ui-action", "read-notes", "write-notes"] },
    actions: ["daily"],
  },
  {
    id: "browser",
    labelKey: "settings.modules.browser",
    descriptionKey: "settings.modules.descriptions.browser",
    status: "ready",
    optIn: true,
    isSupported: isWebTabHostSupported,
    manifest: { permissions: ["network"] },
  },
  {
    id: "creative",
    plugin: true,
    labelKey: "settings.modules.creative",
    descriptionKey: "settings.modules.descriptions.creative",
    status: "ready",
    optIn: true,
    manifest: {
      dependencies: { "amby.databases": "^1.0.0" },
      permissions: [
        "ui-action",
        "ui-panel",
        "read-databases",
        "write-databases",
        "read-notes",
        "write-notes",
      ],
    },
    panels: ["creativeTree"],
    actions: ["creative"],
  },
  {
    id: "excalidraw",
    plugin: true,
    labelKey: "settings.modules.excalidraw",
    descriptionKey: "settings.modules.descriptions.excalidraw",
    status: "ready",
    optIn: true,
    manifest: { permissions: ["ui-panel", "read-notes", "write-notes"] },
  },
]

export const ALL_MODULE_IDS: string[] = MODULE_REGISTRY.map((m) => m.id)
/**
 * Modules enabled by the Standard preset: the ready ones except the opt-in ones. Preview
 * entries stay discoverable but inactive.
 */
export const READY_MODULE_IDS: string[] = MODULE_REGISTRY.filter(
  (module) => module.status === "ready" && !module.optIn,
).map((module) => module.id)

export function findModule(id: string): ModuleDef | undefined {
  const short = id.startsWith("amby.") ? id.slice(5) : id
  return MODULE_REGISTRY.find((m) => m.id === id || m.id === short || `amby.${m.id}` === id)
}

export function isModuleSupported(id: string): boolean {
  const module = findModule(id)
  if (!module) return false
  return module.isSupported ? module.isSupported() : true
}

/**
 * Preview modules remain visible in Settings but cannot be enabled. Beta
 * modules are explicitly available without silently entering new presets.
 */
export function isModuleAvailable(
  id: string,
  _experimental: ModuleAvailability = DEFAULT_MODULE_AVAILABILITY,
): boolean {
  const module = findModule(id)
  if (!module) return false
  return module.status !== "preview"
}

export function availableModuleIds(
  experimental: ModuleAvailability = DEFAULT_MODULE_AVAILABILITY,
): string[] {
  return MODULE_REGISTRY.filter((module) => isModuleAvailable(module.id, experimental)).map(
    (module) => module.id,
  )
}

/** The panel + action defIds contributed by a set of active modules. */
export function contributedDefIds(activeModuleIds: string[]): Set<string> {
  const ids = new Set<string>(BASE_DEF_IDS)
  for (const moduleId of activeModuleIds) {
    const mod = findModule(moduleId)
    if (!mod) continue
    mod.panels?.forEach((p) => ids.add(p))
    mod.actions?.forEach((a) => ids.add(a))
  }
  return ids
}
