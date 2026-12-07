import { createPluginI18n, type ExtensionApi } from "@amby/plugin-api"
import { creativeLocaleResources } from "./resources"

export const CREATIVE_I18N_NAMESPACE = "amby.creative"

const pluginI18n = createPluginI18n(CREATIVE_I18N_NAMESPACE)

/** React hook translating Workshop keys first, falling back to host shared keys. */
export const useCreativeT = pluginI18n.useT

/** Imperative translator scoped to the Workshop namespace with host fallback. */
export const creativeT = pluginI18n.t

/** Active interface language code. */
export const getCreativeLanguage = pluginI18n.getLanguage

/** Qualifies a Workshop key with its namespace for host-rendered contribution labels. */
export function creativeKey(key: string): string {
  return `${CREATIVE_I18N_NAMESPACE}:${key}`
}

/** Registers every language bundle owned by the Creative Workshop plugin. */
export function registerCreativeResources(api: ExtensionApi): void {
  for (const [lang, bundle] of Object.entries(creativeLocaleResources)) {
    api.i18n.addResources(lang, bundle)
  }
}
