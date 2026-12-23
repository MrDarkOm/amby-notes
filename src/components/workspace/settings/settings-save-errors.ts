import { create } from "zustand"
import { SETTINGS_SAVE_ERROR_EVENT } from "../app-config"

export const useSettingsSaveError = create<string | null>(() => null)

export function installSettingsSaveErrorListener(): () => void {
  const receive = (event: Event) => {
    const text = (event as CustomEvent<{ text?: unknown }>).detail?.text
    if (typeof text === "string") useSettingsSaveError.setState(text, true)
  }
  window.addEventListener(SETTINGS_SAVE_ERROR_EVENT, receive)
  return () => window.removeEventListener(SETTINGS_SAVE_ERROR_EVENT, receive)
}
