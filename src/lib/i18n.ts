import i18n from "i18next"
import { initReactI18next } from "react-i18next"
import { isLanguageCode, loadLocale, localeResources } from "@/locales/resources"
import { logger } from "./logger"

export {
  isLanguageCode,
  languageEnglishName,
  SUPPORTED_LANGUAGES,
  type LanguageCode,
} from "@/locales/resources"

void i18n.use(initReactI18next).init({
  resources: localeResources,
  lng: "ru",
  // This also applies to namespaced keys from plugins with English and Russian bundles.
  fallbackLng: (code) => (code === "ru" || code === "en" ? ["ru"] : ["en", "ru"]),
  returnEmptyString: true,
  interpolation: { escapeValue: false },
  react: { bindI18nStore: "added removed" },
})

let languageRequest = 0

/** Apply the latest preference once its dictionary is ready. */
export async function setLanguage(requested: string): Promise<void> {
  const request = ++languageRequest
  let code = isLanguageCode(requested) ? requested : "ru"
  if (!i18n.hasResourceBundle(code, "translation")) {
    try {
      const dictionary = await loadLocale(code)
      if (!i18n.hasResourceBundle(code, "translation")) {
        i18n.addResourceBundle(code, "translation", dictionary)
      }
    } catch {
      // The bundled English dictionary remains available if a locale chunk cannot load.
      logger.warn("i18n.locale_load_failed", { code })
      code = "en"
    }
  }
  if (request !== languageRequest) return
  if (i18n.language !== code) await i18n.changeLanguage(code)
  if (request === languageRequest && typeof document !== "undefined") {
    document.documentElement.lang = code
  }
}

export default i18n
