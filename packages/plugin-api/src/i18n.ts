import type { TFunction } from "i18next"

export type { TFunction }

export interface PluginTranslationResult {
  /** Translator scoped to `[namespace, "translation"]` so plugin keys take precedence and host shared keys remain accessible. */
  t: TFunction
  /** Active interface language code (e.g. `"ru"`, `"en"`). */
  language: string
  /** Subset of the host i18n instance for reading the active language. */
  i18n: {
    readonly language: string
  }
}

export interface PluginI18nTools {
  /** React hook subscribing to language and bundle changes for this plugin's namespace. */
  useT: () => PluginTranslationResult
  /** Imperative translator scoped to this plugin's namespace (tracks the active language dynamically). */
  t: TFunction
  /** Active interface language code. */
  getLanguage: () => string
}
