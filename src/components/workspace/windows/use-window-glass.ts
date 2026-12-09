import { useEffect } from "react"
import { Effect, EffectState, getCurrentWindow } from "@tauri-apps/api/window"
import { errorType, logger } from "@/lib/logger"
import { isTauri } from "@/lib/storage"

interface WindowsClientHints {
  platform: string
  getHighEntropyValues(hints: string[]): Promise<{ platformVersion?: string }>
}

async function windowMaterial(): Promise<Effect | undefined> {
  if (/Mac/u.test(navigator.platform)) return Effect.HudWindow

  const { userAgentData } = navigator as Navigator & { userAgentData?: WindowsClientHints }
  if (userAgentData?.platform !== "Windows") return
  const { platformVersion } = await userAgentData.getHighEntropyValues(["platformVersion"])
  // Windows 11 uses a platform-version major of at least 13 in Edge's client hints.
  if (Number(platformVersion?.split(".")[0]) >= 13) return Effect.Mica
}

let pendingEffect = Promise.resolve()

export function useWindowGlass(enabled: boolean, hydrated: boolean) {
  useEffect(() => {
    if (!hydrated || !isTauri()) return
    const window = getCurrentWindow()
    if (window.label !== "main") return

    const root = document.documentElement
    let cancelled = false
    pendingEffect = pendingEffect
      .then(async () => {
        const material = await windowMaterial()
        if (cancelled || !material) return
        if (enabled) {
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
  }, [enabled, hydrated])
}
