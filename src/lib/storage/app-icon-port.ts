import {
  type AppIconAppearance,
  type AppIconId,
  type AppIconState,
  type ResolvedThemeTone,
} from "../bindings"
import { commands } from "./ordered-commands"
import { callCommand } from "./ipc-result"

export type { AppIconAppearance, AppIconId, AppIconState, ResolvedThemeTone }

export interface AppIconPort {
  available: boolean
  getState(): Promise<AppIconState>
  setIcon(iconId: AppIconId, appearance: AppIconAppearance): Promise<AppIconState>
  syncTheme(tone: ResolvedThemeTone): Promise<AppIconState>
  setCustomIcon(desktopPngBytes: number[], macosPngBytes: number[]): Promise<AppIconState>
  clearCustomIcon(): Promise<AppIconState>
}

export const MOBILE_APP_ICON_APPEARANCE_KEY = "amby.mobile.appIconAppearance"

const BROWSER_ICON_KEY = "amby.desktop.appIcon"
const BROWSER_APPEARANCE_KEY = "amby.desktop.appIconAppearance"
const BROWSER_TONE_KEY = "amby.desktop.appIconTone"
const BROWSER_CUSTOM_KEY = "amby.desktop.appIconCustom"

function isAppIconId(value: string | null): value is AppIconId {
  return value === "default" || value === "writer" || value === "legacy" || value === "custom"
}

function isAppIconAppearance(value: string | null): value is AppIconAppearance {
  return value === "auto" || value === "light" || value === "dark"
}

function isResolvedThemeTone(value: string | null): value is ResolvedThemeTone {
  return value === "light" || value === "dark"
}

function resolveTone(
  appearance: AppIconAppearance,
  lastTone: ResolvedThemeTone,
): ResolvedThemeTone {
  return appearance === "auto" ? lastTone : appearance
}

function bytesToDataUrl(bytes: number[]): string {
  let binary = ""
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.slice(i, i + chunkSize))
  }
  return `data:image/png;base64,${btoa(binary)}`
}

function readBrowserState(): AppIconState {
  try {
    const custom = localStorage.getItem(BROWSER_CUSTOM_KEY)
    const rawIcon = localStorage.getItem(BROWSER_ICON_KEY)
    const rawAppearance = localStorage.getItem(BROWSER_APPEARANCE_KEY)
    const rawTone = localStorage.getItem(BROWSER_TONE_KEY)
    const active: AppIconId = isAppIconId(rawIcon)
      ? rawIcon === "custom" && !custom
        ? "default"
        : rawIcon
      : "default"
    const appearance: AppIconAppearance = isAppIconAppearance(rawAppearance)
      ? rawAppearance
      : "dark"
    const lastTone: ResolvedThemeTone = isResolvedThemeTone(rawTone) ? rawTone : "dark"
    return {
      active,
      appearance,
      effectiveTone: resolveTone(appearance, lastTone),
      hasCustom: Boolean(custom),
      customPreviewDataUrl: custom,
      persistence: "unsupported",
    }
  } catch {
    return {
      active: "default",
      appearance: "dark",
      effectiveTone: "dark",
      hasCustom: false,
      customPreviewDataUrl: null,
      persistence: "unsupported",
    }
  }
}

function createBrowserAppIconPort(): AppIconPort {
  return {
    available: false,
    getState: async () => readBrowserState(),
    setIcon: async (iconId, appearance) => {
      const current = readBrowserState()
      if (iconId === "custom" && !current.hasCustom) {
        throw new Error("customAppIconMissing")
      }
      try {
        localStorage.setItem(BROWSER_ICON_KEY, iconId)
        localStorage.setItem(BROWSER_APPEARANCE_KEY, appearance)
      } catch {
        // ignore storage errors in private browser contexts
      }
      return readBrowserState()
    },
    syncTheme: async (tone) => {
      try {
        localStorage.setItem(BROWSER_TONE_KEY, tone)
      } catch {
        // ignore storage errors
      }
      return readBrowserState()
    },
    setCustomIcon: async (desktopPngBytes) => {
      const dataUrl = bytesToDataUrl(desktopPngBytes)
      try {
        localStorage.setItem(BROWSER_CUSTOM_KEY, dataUrl)
        localStorage.setItem(BROWSER_ICON_KEY, "custom")
      } catch {
        // ignore storage errors
      }
      return readBrowserState()
    },
    clearCustomIcon: async () => {
      const current = readBrowserState()
      const nextActive: AppIconId = current.active === "custom" ? "default" : current.active
      try {
        localStorage.removeItem(BROWSER_CUSTOM_KEY)
        localStorage.setItem(BROWSER_ICON_KEY, nextActive)
      } catch {
        // ignore storage errors
      }
      return readBrowserState()
    },
  }
}

const toError = (error: string | null) => new Error(error ?? "appIconFailed")

function createNativeAppIconPort(): AppIconPort {
  return {
    available: true,
    getState: () => callCommand(commands.getAppIconState(), toError),
    setIcon: (iconId, appearance) => callCommand(commands.setAppIcon(iconId, appearance), toError),
    syncTheme: (tone) => callCommand(commands.syncAppIconTheme(tone), toError),
    setCustomIcon: (desktopPngBytes, macosPngBytes) =>
      callCommand(commands.setCustomAppIcon(desktopPngBytes, macosPngBytes), toError),
    clearCustomIcon: () => callCommand(commands.clearCustomAppIcon(), toError),
  }
}

export function resolveAndroidAliasKey(
  style: "default" | "writer" | "legacy",
  tone: ResolvedThemeTone,
): string {
  if (style === "writer") return tone === "dark" ? "writer-dark" : "writer"
  return tone === "light" ? `${style}-light` : style
}

/** The variant chosen on the phone; until a choice is made, the one its launcher already shows. */
export function readMobileAppIconAppearance(): AppIconAppearance {
  try {
    const stored = localStorage.getItem(MOBILE_APP_ICON_APPEARANCE_KEY)
    if (isAppIconAppearance(stored)) return stored
  } catch {
    // ignore storage errors
  }
  const current = window.AmbyAndroid?.appIcon?.()
  return current === "default-light" ||
    current === "writer" ||
    current === "legacy-light" ||
    current === "minimal"
    ? "light"
    : "dark"
}

export function resolveAppIconPort(): AppIconPort {
  const native = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window
  return native ? createNativeAppIconPort() : createBrowserAppIconPort()
}
