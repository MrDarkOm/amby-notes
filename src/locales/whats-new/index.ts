import type { LanguageCode } from "../resources"
import type { WhatsNewTexts } from "./types"

const texts: Record<LanguageCode, () => Promise<{ default: WhatsNewTexts }>> = {
  ru: () => import("./ru"),
  en: () => import("./en"),
  de: () => import("./de"),
  es: () => import("./es"),
  fr: () => import("./fr"),
  it: () => import("./it"),
  pl: () => import("./pl"),
  "pt-BR": () => import("./pt-BR"),
  tr: () => import("./tr"),
  uk: () => import("./uk"),
  ja: () => import("./ja"),
  "zh-CN": () => import("./zh-CN"),
  ko: () => import("./ko"),
}

export async function loadWhatsNewTexts(language: string): Promise<WhatsNewTexts> {
  const load = texts[language as LanguageCode] ?? texts.en
  return (await load()).default
}
