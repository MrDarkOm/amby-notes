import { useEffect } from "react"
import { Effect, EffectState, getCurrentWindow } from "@tauri-apps/api/window"
import { errorType, logger } from "@/lib/logger"
import { isTauri } from "@/lib/storage"
import type { GlassStyle } from "../app-config"

interface WindowsClientHints {
  platform: string
  getHighEntropyValues(hints: string[]): Promise<{ platformVersion?: string }>
}

/** Windows that carry the glass: the workspace and the standalone settings window. */
const GLASS_WINDOWS = ["main", "settings"]

/** The native material of each style. */
type GlassMaterials = Record<GlassStyle, Effect>

async function platformMaterials(): Promise<GlassMaterials | undefined> {
  if (/Mac/u.test(navigator.platform)) {
    // The standard window material, as Apple's own windows use it: it follows the window's
    // appearance (set below) and carries the colour of what is behind, darkened in dark mode, so
    // a bright desktop tints the glass instead of washing it out. One material for every style;
    // the CSS values tell the styles apart.
    return {
      liquid: Effect.UnderWindowBackground,
      frosted: Effect.UnderWindowBackground,
      clear: Effect.UnderWindowBackground,
    }
  }

  const { userAgentData } = navigator as Navigator & { userAgentData?: WindowsClientHints }
  if (userAgentData?.platform !== "Windows") return
  const { platformVersion } = await userAgentData.getHighEntropyValues(["platformVersion"])
  // Windows 11 uses a platform-version major of at least 13 in Edge's client hints.
  if (Number(platformVersion?.split(".")[0]) >= 13) {
    return { liquid: Effect.Acrylic, frosted: Effect.Mica, clear: Effect.Acrylic }
  }
}

let pendingEffect = Promise.resolve()

export function useWindowGlass(
  enabled: boolean,
  hydrated: boolean,
  style: GlassStyle = "liquid",
  appearance?: "light" | "dark",
) {
  useEffect(() => {
    if (!hydrated || !isTauri()) return
    const window = getCurrentWindow()
    if (!GLASS_WINDOWS.includes(window.label)) return

    const root = document.documentElement
    let cancelled = false
    pendingEffect = pendingEffect
      .then(async () => {
        const materials = await platformMaterials()
        if (cancelled || !materials) return
        if (enabled) {
          const material = materials[style]
          // The material draws itself light or dark by the window's appearance, not the page's:
          // without this a dark theme sits on light glass whenever macOS is in light mode.
          if (appearance) {
            await window.setTheme(appearance).catch((error: unknown) => {
              // The glass still works in the system appearance; only its shade may not match.
              logger.debug("window_state.glass_theme_failed", { errorType: errorType(error) })
            })
          }
          // Keep the material live while another app is focused: by default macOS
          // turns an inactive window's material into an opaque grey.
          await window.setEffects({ effects: [material], state: EffectState.Active })
          if (!cancelled) root.dataset.nativeGlass = "true"
        } else {
          await window.clearEffects()
        }
      })
      .catch((error) => {
        logger.warn("window_state.glass_failed", { errorType: errorType(error) })
      })

    return () => {
      cancelled = true
      delete root.dataset.nativeGlass
    }
  }, [enabled, hydrated, style, appearance])
}
