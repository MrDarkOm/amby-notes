"use client"

import { IconButton } from "@/components/ui/icon-button"
import * as React from "react"
import { useTranslation } from "react-i18next"
import { getCurrentWindow } from "@tauri-apps/api/window"
import { Maximize2, Minimize2, Minus, X } from "lucide-react"

import { isMobileShell } from "@/lib/platform"
import { isTauri } from "@/lib/storage"
import { adoptAsyncDisposer } from "@/lib/async-disposable"

const isMac = typeof navigator !== "undefined" && /Mac/i.test(navigator.platform)

/** Minimal draggable header shown on the empty-vault screen. */
export function EmptyStateHeader() {
  // A mobile shell has one full-screen window: no window controls, and the desktop window
  // permissions (minimize, maximize, drag) are not granted there.
  const desktopWindow = isTauri() && !isMobileShell()
  const { t } = useTranslation()
  const [isMaximized, setIsMaximized] = React.useState(false)
  const lastClickRef = React.useRef(0)

  React.useEffect(() => {
    if (!desktopWindow) return
    const win = getCurrentWindow()
    win
      .isMaximized()
      .then(setIsMaximized)
      // The window state is only for the icon of the button; it is read again on the next resize.
      .catch(() => {})
    return adoptAsyncDisposer(
      win.onResized(() =>
        win
          .isMaximized()
          .then(setIsMaximized)
          // The window state is only for the icon of the button; it is read again on the next
          // resize.
          .catch(() => {}),
      ),
    )
  }, [desktopWindow])

  function handleMouseDown(e: React.MouseEvent) {
    if (e.button !== 0 || !desktopWindow) return
    e.preventDefault()
    const now = Date.now()
    const since = now - lastClickRef.current
    lastClickRef.current = now
    if (since < 300) {
      lastClickRef.current = 0
      getCurrentWindow().toggleMaximize()
    } else {
      getCurrentWindow()
        .startDragging()
        // Window gesture of the system: if it is refused nothing is lost and the person can repeat
        // it.
        .catch(() => {})
    }
  }

  return (
    <header
      data-glass-frame=""
      className="amby-startup-header relative z-dropdown flex h-10 shrink-0 select-none items-stretch bg-surface"
    >
      {/* macOS traffic-light spacer */}
      {isMac && <div className="w-20 shrink-0" onMouseDown={handleMouseDown} />}

      {/* Logo / app name */}
      <div className="flex shrink-0 items-center gap-2 px-3" onMouseDown={handleMouseDown}>
        <span className="text-sm font-semibold text-fg">{t("app.name")}</span>
      </div>

      {/* Drag region fills the rest */}
      <div className="h-full flex-1 cursor-default" onMouseDown={handleMouseDown} />

      {/* Windows: window controls */}
      {!isMac && !isMobileShell() && (
        <div className="flex shrink-0 items-center">
          <IconButton
            size="icon-lg"
            onClick={() => isTauri() && getCurrentWindow().minimize()}
            label={t("settings.window.minimize")}
            className="w-12 rounded-none"
          >
            <Minus className="size-4" />
          </IconButton>
          <IconButton
            size="icon-lg"
            onClick={() => isTauri() && getCurrentWindow().toggleMaximize()}
            label={isMaximized ? t("settings.window.restore") : t("settings.window.maximize")}
            className="w-12 rounded-none"
          >
            {isMaximized ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}
          </IconButton>
          <IconButton
            size="icon-lg"
            onClick={() => isTauri() && getCurrentWindow().close()}
            label={t("common.close")}
            className="w-12 rounded-none hover:bg-danger hover:text-fg-on-danger active:bg-danger/90"
          >
            <X className="size-4" />
          </IconButton>
        </div>
      )}
    </header>
  )
}
