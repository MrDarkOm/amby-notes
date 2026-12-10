/** Search-only vocabulary; UI labels remain in resources.ts. Unicode keys are never persisted. */
export interface EmojiSearchLocale {
  locale: string
  /** Record provenance and review the full license before bundling a language pack. */
  source: string
  revision: string
  license: string
  keywords: Readonly<Record<string, readonly string[]>>
}

/** Emoji Mart supplies English. Regional UI languages inherit their bundled base vocabulary. */
export async function loadEmojiSearchLocales(
  language: string,
): Promise<readonly EmojiSearchLocale[]> {
  const baseLanguage = language.toLowerCase().split(/[-_]/u, 1)[0]
  if (baseLanguage === "ru") {
    const { default: ru } = await import("./emoji-search/ru.json")
    return [ru]
  }
  return []
}
