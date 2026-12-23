import i18n from "@/lib/i18n"
import {
  DEFAULT_STARTER_ID,
  findStarter,
  STARTER_IDS,
  STARTER_PRESETS,
  toShortModuleId,
  WRITER_MODULES,
  type StarterId,
  type StarterPreset,
} from "@/lib/modules"
import type { ActivityButton, PanelId, Side } from "./panel-registry"
import type { Preset } from "./presets"

export {
  DEFAULT_STARTER_ID,
  findStarter,
  STARTER_IDS,
  STARTER_PRESETS,
  WRITER_MODULES,
  type StarterId,
  type StarterPreset,
}

export interface OwnPresetLayout {
  layout?: ActivityButton[]
  activeBySide?: Record<Side, PanelId | null>
}

const DEFAULT_ACTIVE_BY_SIDE: Record<Side, PanelId | null> = { left: "files", right: "info" }

/**
 * A preset of the person's own with the given modules. When no custom dock layout is passed, its
 * layout is empty so it takes the standard dock limited to its modules (see `applyPreset` in
 * use-presets). When migrating an existing vault, its saved dock buttons and sides are preserved.
 */
export function createOwnPreset(
  modules: string[],
  label = i18n.t("presets.own"),
  now = Date.now(),
  layoutOptions?: OwnPresetLayout,
): Preset {
  return {
    id: `custom-${now}`,
    label,
    builtin: false,
    locked: false,
    activeModules: [...new Set(modules.map(toShortModuleId))],
    layout: layoutOptions?.layout ? [...layoutOptions.layout] : [],
    activeBySide: layoutOptions?.activeBySide
      ? { ...layoutOptions.activeBySide }
      : { ...DEFAULT_ACTIVE_BY_SIDE },
  }
}

const sameModules = (a: string[], b: string[]) => {
  const left = new Set(a.map(toShortModuleId))
  const right = new Set(b.map(toShortModuleId))
  return left.size === right.size && [...left].every((id) => right.has(id))
}

const dockKey = (buttons: ActivityButton[]) =>
  (["left", "right"] as const)
    .flatMap((side) =>
      buttons
        .filter((button) => button.side === side)
        .sort((a, b) => a.order - b.order)
        .map(
          (button) =>
            `${side}:${button.defId}${button.hidden && button.defId !== "favorites" ? ":hidden" : ""}`,
        ),
    )
    .join("|")

const layoutCompatible = (preset: Preset, layoutOptions?: OwnPresetLayout) => {
  const targetButtons = layoutOptions?.layout ?? []
  if (targetButtons.length === 0) return preset.layout.length === 0
  if (preset.layout.length === 0) return false
  return dockKey(preset.layout) === dockKey(targetButtons)
}

/**
 * A vault always runs a preset of the person's own. When the running one is a built-in (a vault
 * made before built-ins left the list) or unknown, this picks the person's preset with the same
 * modules (and compatible layout), or makes one from the running modules and layout. Returns null
 * when nothing has to change.
 */
export function ensureOwnPreset(
  activePresetId: string | null | undefined,
  customPresets: Preset[],
  runningModules: string[],
  now = Date.now(),
  layoutOptions?: OwnPresetLayout,
): { presets: Preset[]; activeId: string; created: boolean } | null {
  if (activePresetId && customPresets.some((preset) => preset.id === activePresetId)) return null
  const match = customPresets.find(
    (preset) =>
      sameModules(preset.activeModules, runningModules) && layoutCompatible(preset, layoutOptions),
  )
  if (match) return { presets: customPresets, activeId: match.id, created: false }
  const own = createOwnPreset(runningModules, undefined, now, layoutOptions)
  return { presets: [...customPresets, own], activeId: own.id, created: true }
}
