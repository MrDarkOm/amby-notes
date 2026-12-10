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
    // One see-through material for every style; the CSS values tell the styles apart.
    return { liquid: Effect.HudWindow, frosted: Effect.HudWindow, clear: Effect.HudWindow }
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

export function useWindowGlass(enabled: boolean, hydrated: boolean, style: GlassStyle = "liquid") {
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
  }, [enabled, hydrated, style])
}
