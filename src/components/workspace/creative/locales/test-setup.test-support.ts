import type { TFunction } from "@amby/plugin-api"
import { getFixedTestT, registerPluginResources, setTestLanguage } from "@amby/plugin-api/testing"
import { CREATIVE_I18N_NAMESPACE } from "./i18n"
import { creativeLocaleResources } from "./resources"

/** Registers the Workshop locale bundles in the test i18n instance without full activation. */
export function registerCreativeTestLocales(): void {
  registerPluginResources(CREATIVE_I18N_NAMESPACE, creativeLocaleResources)
}

/** Registers Workshop locales and sets the active test language (default: `"ru"`). */
export async function setupCreativeTestI18n(lang = "ru"): Promise<void> {
  registerCreativeTestLocales()
  await setTestLanguage(lang)
}

/** Returns a fixed-language translator for Workshop unit tests. */
export function creativeFixedT(lang: string): TFunction {
  registerCreativeTestLocales()
  return getFixedTestT(CREATIVE_I18N_NAMESPACE, lang)
}
