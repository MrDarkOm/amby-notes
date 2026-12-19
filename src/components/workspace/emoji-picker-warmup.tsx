import * as React from "react"
import { useTheme } from "next-themes"
import { useTranslation } from "react-i18next"
import { loadEmojiPicker } from "@/lib/emoji/load-picker"
import { errorType, logger } from "@/lib/logger"
import { emojiPickerI18n } from "@/lib/emoji/picker-i18n"
import { isMobileShell } from "@/lib/platform"

/** Runs only after hydrated preferences and startup gates have mounted the workspace. */
export function EmojiPickerWarmup() {
  const { resolvedTheme } = useTheme()
  const { t, i18n } = useTranslation()
  const labels = React.useMemo(() => emojiPickerI18n(t), [t])
  const language = i18n.resolvedLanguage ?? i18n.language
  React.useEffect(() => {
    if (!resolvedTheme || isMobileShell()) return
    let cancelled = false
    const warm = () => {
      void loadEmojiPicker(language)
        .then(([{ warmEmojiPicker }, searchLocales]) => {
          if (cancelled) return
          warmEmojiPicker({
            language,
            searchLocales,
            i18n: labels,
            theme: resolvedTheme === "dark" ? "dark" : "light",
          })
        })
        .catch((error: unknown) => {
          // Warmup is optional. Opening a picker can still try to load it.
          if (!cancelled) logger.warn("emoji.picker_warmup_failed", { errorType: errorType(error) })
        })
    }
    if (typeof window.requestIdleCallback === "function") {
      const task = window.requestIdleCallback(warm, { timeout: 1500 })
      return () => {
        cancelled = true
        window.cancelIdleCallback(task)
      }
    }
    const task = window.setTimeout(warm, 300)
    return () => {
      cancelled = true
      window.clearTimeout(task)
    }
  }, [language, labels, resolvedTheme])
  return null
}
