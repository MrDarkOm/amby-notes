import { loadEmojiSearchLocales } from "@/locales/emoji-search"

export function loadEmojiPicker(language: string) {
  return Promise.all([import("./picker-runtime"), loadEmojiSearchLocales(language)])
}
