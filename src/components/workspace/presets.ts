import { isPluginScopedId } from "@/lib/modules/host/plugin-ids"
import { type ActivityButton, type PanelDef, type PanelId, type Side } from "./panel-registry"
import { DEFAULT_BUTTONS, findButtonDef, PERSISTENT_ACTION_BUTTONS } from "./panel-definitions"
import {
  ALL_MODULE_IDS,
  BASE_DEF_IDS,
  MODULE_REGISTRY,
  READY_MODULE_IDS,
  contributedDefIds,
} from "./modules"
import i18n from "@/lib/i18n"
import { findStarter, toShortModuleId, type StarterId } from "@/lib/modules"

/**
 * A preset is a declarative description of which modules are active and how the
 * UI is laid out. Switching presets is a hot-swap (see use-presets).
 */
export interface Preset {
  id: string
  /** Custom/user label. Built-ins resolve labelKey at render/export time. */
  label?: string
  labelKey?: string
  /** Ships with the app. */
  builtin?: boolean
  /** Cannot be edited or removed (the Simple fallback). */
  locked?: boolean
  activeModules: string[]
  layout: ActivityButton[]
  activeBySide: Record<Side, PanelId | null>
}

/**
 * Simple: hard-wired, zero-overhead, the emergency fallback. Pure Markdown —
 * the core file, archive, properties, and search tools. Cannot be edited or
 * removed, so a broken or foreign preset always has a safe place to fall back to.
 */
export const SIMPLE_PRESET: Preset = {
  id: "simple",
  labelKey: "presets.simple",
  builtin: true,
  locked: true,
  activeModules: [],
  layout: [
    { defId: "files", side: "left", order: 0 },
    { defId: "archive", side: "left", order: 1 },
    { defId: "search", side: "left", order: 1 },
    { defId: "info", side: "right", order: 0 },
    { defId: "attachments", side: "right", order: 1 },
  ],
  activeBySide: { left: "files", right: null },
}

/** Standard: the balanced default (tree, tags, favorites, properties, links, graph). */
export const STANDARD_PRESET: Preset = {
  id: "standard",
  labelKey: "presets.standard",
  builtin: true,
  activeModules: READY_MODULE_IDS,
  layout: DEFAULT_BUTTONS,
  activeBySide: { left: "files", right: "info" },
}

export const BUILTIN_PRESETS: Preset[] = [SIMPLE_PRESET, STANDARD_PRESET]

export const DEFAULT_PRESET_ID = STANDARD_PRESET.id

/** Resolve a preset id, falling back to Standard for unknown ids. */
export function getPreset(id: string | null | undefined): Preset {
  return BUILTIN_PRESETS.find((p) => p.id === id) ?? STANDARD_PRESET
}

/**
 * Validate a preset parsed from JSON (used by import in Phase 3). Drops unknown
 * buttons and unknown modules so a malformed or foreign preset can't wedge the
 * UI. Returns null if the basic shape is wrong.
 */
function validatePreset(raw: unknown): Preset | null {
  if (!raw || typeof raw !== "object") return null
  const r = raw as Record<string, unknown>
  if (typeof r.id !== "string" || typeof r.label !== "string") return null
  if (!Array.isArray(r.layout) || !Array.isArray(r.activeModules)) return null

  const layout = (r.layout as unknown[]).filter(
    (b): b is ActivityButton =>
      !!b &&
      typeof b === "object" &&
      typeof (b as ActivityButton).defId === "string" &&
      !!findButtonDef((b as ActivityButton).defId),
  )
  const known = new Set<string>([...ALL_MODULE_IDS, ...ALL_MODULE_IDS.map((id) => `amby.${id}`)])
  const activeModules = (r.activeModules as unknown[])
    .filter((m): m is string => typeof m === "string" && known.has(m))
    .map((m) => (m.startsWith("amby.") ? m.slice(5) : m))
  const side = (r.activeBySide ?? {}) as Record<string, PanelId | null>
  return {
    id: r.id,
    label: r.label,
    locked: false,
    activeModules,
    layout,
    activeBySide: { left: side.left ?? null, right: side.right ?? null },
  }
}

/**
 * The buttons of a preset's layout whose defId is contributed by one of its
 * active modules — so a layout can carry buttons that stay hidden until their
 * module is enabled.
 */
export function uniqueButtons(buttons: ActivityButton[]): ActivityButton[] {
  const seen = new Set<string>()
  return buttons.filter((button) => {
    if (seen.has(button.defId)) return false
    seen.add(button.defId)
    return true
  })
}

/**
 * Union a persisted button layout with the buttons of the active modules, appending any that
 * are missing: the preset's own placement first, then the standard one (`DEFAULT_BUTTONS`), so a
 * module added after a custom layout was saved (Daily notes, AI) still shows its button. A button
 * the person hid stays in the saved layout with `hidden` and is not added again; it stays an
 * ordinary, draggable activity-bar button.
 */
export function mergeMissingButtons(
  saved: ActivityButton[],
  preset: Preset,
  activeModules = preset.activeModules,
): ActivityButton[] {
  const allowed = contributedDefIds(activeModules)
  // A button of a module that is off is not shown: a layout saved while the module was on, or
  // edited since, may still hold it.
  const ownedByModules = new Set(
    MODULE_REGISTRY.flatMap((module) => [...(module.panels ?? []), ...(module.actions ?? [])]),
  )
  const uniqueSaved = uniqueButtons(saved).filter(
    (button) => allowed.has(button.defId) || !ownedByModules.has(button.defId),
  )
  const have = new Set(uniqueSaved.map((b) => b.defId))
  const fromModules = allowed
  const inPreset = new Set(preset.layout.map((b) => b.defId))
  const standardPlaces = DEFAULT_BUTTONS.filter(
    (b) => !inPreset.has(b.defId) && fromModules.has(b.defId) && !BASE_DEF_IDS.has(b.defId),
  )
  const missing = visibleLayout({
    ...preset,
    layout: [...preset.layout, ...standardPlaces],
    activeModules,
  }).filter((b) => !have.has(b.defId))
  if (missing.length === 0) return uniqueSaved
  const maxOrder: Record<string, number> = {}
  for (const b of uniqueSaved) maxOrder[b.side] = Math.max(maxOrder[b.side] ?? -1, b.order)
  return [
    ...uniqueSaved,
    ...missing.map((b) => {
      const order = (maxOrder[b.side] ?? -1) + 1
      maxOrder[b.side] = order
      return { ...b, side: b.side, order }
    }),
  ]
}

/** Adds the buttons of running plugins that have no place on the dock yet, after the others. */
export function withPluginPanelButtons(
  buttons: ActivityButton[],
  panels: readonly PanelDef[],
): ActivityButton[] {
  const placed = new Set(buttons.map((button) => button.defId))
  const missing = panels.filter(({ id }) => isPluginScopedId(id) && !placed.has(id))
  if (missing.length === 0) return buttons
  const next = [...buttons]
  for (const { id, side = "right" } of missing) {
    const orders = next.filter((button) => button.side === side).map((button) => button.order)
    next.push({ defId: id, side, order: Math.max(-1, ...orders) + 1 })
  }
  return next
}

export function visibleLayout(preset: Preset): ActivityButton[] {
  const allowed = contributedDefIds(preset.activeModules)
  const visible = preset.layout.filter((button) => {
    const def = findButtonDef(button.defId)
    // The place of a plugin's panel is kept while the plugin is off.
    return (
      allowed.has(button.defId) ||
      isPluginScopedId(button.defId) ||
      (def?.kind === "action" && def.persistent)
    )
  })
  const present = new Set(visible.map((button) => button.defId))
  const seen = new Set<string>()
  return [
    ...visible,
    ...PERSISTENT_ACTION_BUTTONS.filter((button) => !present.has(button.defId)),
  ].filter((button) => {
    if (seen.has(button.defId)) return false
    seen.add(button.defId)
    return true
  })
}

/**
 * What a preset consists of, in a form that can be compared: the modules and, per dock, the order
 * of the buttons and which are hidden. Numbers of `order` and the panel that happens to be open
 * are left out, so renumbering or opening a panel is not a change. The favorites button is
 * governed by its own setting and never counts, and neither do the buttons plugins add themselves.
 */
export function presetFingerprint(modules: string[], buttons: ActivityButton[]): string {
  const shortModules = [...new Set(modules.map(toShortModuleId))].sort()
  const dock = (["left", "right"] as const).flatMap((side) =>
    buttons
      .filter((button) => button.side === side && !isPluginScopedId(button.defId))
      .sort((a, b) => a.order - b.order)
      .map(
        (button) =>
          `${side}:${button.defId}${button.hidden && button.defId !== "favorites" ? ":hidden" : ""}`,
      ),
  )
  return JSON.stringify([shortModules, dock])
}

// ── Import / export ─────────────────────────────────────────────────────────

/** On-disk shape of an exported preset (the unit of sharing/selling). */
interface PresetFile {
  format: "amby-preset"
  version: 1
  preset: {
    id: string
    label: string
    activeModules: string[]
    layout: ActivityButton[]
    activeBySide: Record<Side, PanelId | null>
  }
}

/** Serialize a preset to the shareable JSON file format. */
export function serializePreset(preset: Preset): string {
  const file: PresetFile = {
    format: "amby-preset",
    version: 1,
    preset: {
      id: preset.id,
      label: preset.label ?? i18n.t(preset.labelKey ?? "presets.standard"),
      activeModules: preset.activeModules,
      layout: preset.layout,
      activeBySide: preset.activeBySide,
    },
  }
  return JSON.stringify(file, null, 2)
}

/** Parse + validate a preset from exported JSON (wrapped) or a bare preset. */
export function parsePresetFile(text: string): Preset | null {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    return null
  }
  const wrapped =
    data && typeof data === "object" && "preset" in (data as Record<string, unknown>)
      ? (data as Record<string, unknown>).preset
      : data
  return validatePreset(wrapped)
}

/** What a reset of the running preset puts back: the dock only, or the modules as well. */
export type PresetResetScope = "layout" | "all"

/**
 * The standard dock as a starting set has it, for the given running modules. A running module the
 * set does not have keeps its button in the dock, hidden, so the dock menu can show it again.
 * `current` gives the buttons plugins added themselves.
 */
export function starterLayout(
  starterId: StarterId,
  modules: string[],
  current: ActivityButton[] = [],
): ActivityButton[] {
  const inSet = new Set(findStarter(starterId).modules.map(toShortModuleId))
  const outside = new Set(
    MODULE_REGISTRY.filter((module) => !inSet.has(module.id)).flatMap((module) => [
      ...(module.panels ?? []),
      ...(module.actions ?? []),
    ]),
  )
  const buttons = mergeMissingButtons(DEFAULT_BUTTONS, STANDARD_PRESET, modules).map((button) =>
    outside.has(button.defId) ? { ...button, hidden: true } : button,
  )
  const ofPlugins = current
    .filter((button) => isPluginScopedId(button.defId))
    .map((button) => ({ ...button, hidden: true }))
  return [...buttons, ...ofPlugins]
}
