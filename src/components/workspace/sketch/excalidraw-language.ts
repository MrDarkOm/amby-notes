/** Excalidraw names most languages with a region; Amby does not. */
const EXCALIDRAW_LANGUAGES: Readonly<Record<string, string>> = {
  ru: "ru-RU",
  en: "en",
  de: "de-DE",
  es: "es-ES",
  fr: "fr-FR",
  it: "it-IT",
  pl: "pl-PL",
  "pt-BR": "pt-BR",
  tr: "tr-TR",
  uk: "uk-UA",
  ja: "ja-JP",
  "zh-CN": "zh-CN",
  ko: "ko-KR",
}

export function excalidrawLanguage(language: string): string {
  return EXCALIDRAW_LANGUAGES[language] ?? "en"
}
