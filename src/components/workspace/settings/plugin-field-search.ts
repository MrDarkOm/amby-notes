import type { TFunction } from "i18next"
import { validSettingFields } from "@/lib/modules/host/plugin-settings"
import type { ModuleDefinition } from "@/lib/modules/host/sdk"
import { toCanonicalModuleId } from "@/lib/modules/types"
import { findModule } from "../modules"
import type { SearchResultItem } from "./settings-search"

/** Search entries for the fields plugins declare; `moduleIds` are the plugins that are on. */
export function buildPluginFieldEntries(
  t: TFunction,
  moduleIds: readonly string[],
  getDefinition: (id: string) => ModuleDefinition | undefined,
): SearchResultItem[] {
  return moduleIds.flatMap((id) => {
    const namespace = toCanonicalModuleId(id)
    const definition = getDefinition(namespace)
    if (!definition) return []
    const text = (value: string) => t(value, { ns: namespace, defaultValue: value })
    const known = findModule(namespace)
    const name = known ? t(known.labelKey) : definition.manifest.name
    return validSettingFields(definition.settingFields).map((field) => ({
      section: "plugins" as const,
      label: text(field.label),
      description: [
        name,
        ...(field.description ? [text(field.description)] : []),
        ...(field.type === "select" ? field.options.map((option) => text(option.label)) : []),
      ].join(" · "),
      targetId: known?.id ?? namespace,
    }))
  })
}
