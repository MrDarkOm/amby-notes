// User-facing application strings: one file per language next to this one (ru.ts, en.ts, …).
// Russian is the source of every key and the initial fallback; preferences switch to the stored
// language after hydration. Russian and English are bundled with the app; every other language is
// loaded only when it is chosen (`loadLocale`), so a language nobody uses costs nothing.

import { en } from "./en"
import { ru } from "./ru"
import type { LocaleDictionary } from "./shape"

/**
 * One central registry for settings, validation and language packs. `nativeName` is how the
 * language names itself in the picker, so a person who switched by mistake can find their own;
 * `englishName` tells the AI model which language to answer in.
 */
export const SUPPORTED_LANGUAGES = [
  { code: "ru", nativeName: "Русский", englishName: "Russian", sketchCode: "ru-RU" },
  { code: "en", nativeName: "English", englishName: "English", sketchCode: "en" },
  { code: "de", nativeName: "Deutsch", englishName: "German", sketchCode: "de-DE" },
  { code: "es", nativeName: "Español", englishName: "Spanish", sketchCode: "es-ES" },
  { code: "fr", nativeName: "Français", englishName: "French", sketchCode: "fr-FR" },
  { code: "it", nativeName: "Italiano", englishName: "Italian", sketchCode: "it-IT" },
  { code: "pl", nativeName: "Polski", englishName: "Polish", sketchCode: "pl-PL" },
  {
    code: "pt-BR",
    nativeName: "Português (Brasil)",
    englishName: "Brazilian Portuguese",
    sketchCode: "pt-BR",
  },
  { code: "tr", nativeName: "Türkçe", englishName: "Turkish", sketchCode: "tr-TR" },
  { code: "uk", nativeName: "Українська", englishName: "Ukrainian", sketchCode: "uk-UA" },
  { code: "ja", nativeName: "日本語", englishName: "Japanese", sketchCode: "ja-JP" },
  { code: "zh-CN", nativeName: "简体中文", englishName: "Simplified Chinese", sketchCode: "zh-CN" },
  { code: "ko", nativeName: "한국어", englishName: "Korean", sketchCode: "ko-KR" },
] as const

export type LanguageCode = (typeof SUPPORTED_LANGUAGES)[number]["code"]

/** The dictionaries bundled with the app. */
export const localeResources = { ru: { translation: ru }, en: { translation: en } }

const lazyLocales: Record<
  Exclude<LanguageCode, keyof typeof localeResources>,
  () => Promise<LocaleDictionary>
> = {
  de: () => import("./de").then((module) => module.de),
  es: () => import("./es").then((module) => module.es),
  fr: () => import("./fr").then((module) => module.fr),
  it: () => import("./it").then((module) => module.it),
  pl: () => import("./pl").then((module) => module.pl),
  "pt-BR": () => import("./pt-BR").then((module) => module.ptBR),
  tr: () => import("./tr").then((module) => module.tr),
  uk: () => import("./uk").then((module) => module.uk),
  ja: () => import("./ja").then((module) => module.ja),
  "zh-CN": () => import("./zh-CN").then((module) => module.zhCN),
  ko: () => import("./ko").then((module) => module.ko),
}

/** The dictionary of `code`: bundled ones at once, the others from their own chunk. */
export function loadLocale(code: LanguageCode): Promise<LocaleDictionary> {
  if (code === "ru" || code === "en") return Promise.resolve(localeResources[code].translation)
  return lazyLocales[code]()
}

/** The English name of a language code (for the AI model); English when the code is unknown. */
export function languageEnglishName(code: string): string {
  return SUPPORTED_LANGUAGES.find((language) => language.code === code)?.englishName ?? "English"
}

/** Validate stored values and callers that supply a language at runtime. */
export function isLanguageCode(code: unknown): code is LanguageCode {
  return SUPPORTED_LANGUAGES.some((language) => language.code === code)
}
