"use client"

import * as React from "react"
import { useTheme } from "next-themes"

import { isMobileShell } from "@/lib/platform"
import {
  readMobileAppIconAppearance,
  resolveAndroidAliasKey,
  resolveAppIconPort,
  type ResolvedThemeTone,
} from "@/lib/storage/app-icon-port"

const MOBILE_ICON_KEY = "amby.mobile.appIcon"

export function AppIconThemeSync() {
  const { resolvedTheme } = useTheme()
  const port = React.useMemo(() => resolveAppIconPort(), [])

  React.useEffect(() => {
    if (!resolvedTheme) return
    const tone: ResolvedThemeTone = resolvedTheme === "dark" ? "dark" : "light"
    if (isMobileShell()) {
      try {
        if (readMobileAppIconAppearance() !== "auto") return
        const storedStyle = localStorage.getItem(MOBILE_ICON_KEY)
        const style =
          storedStyle === "writer" || storedStyle === "minimal" ? storedStyle : "default"
        window.AmbyAndroid?.setAppIcon?.(resolveAndroidAliasKey(style, tone))
      } catch {
        // ignore storage errors
      }
      return
    }
    if (!port.available) return
    void port.syncTheme(tone).catch(() => {
      // non-fatal background sync
    })
  }, [port, resolvedTheme])

  return null
}
