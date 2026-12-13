import { useCallback, useEffect } from "react"
import { emit, listen } from "@tauri-apps/api/event"
import { adoptAsyncDisposer } from "@/lib/async-disposable"
import { errorType, logger } from "@/lib/logger"
import { isTauri } from "@/lib/storage"
import {
  OPEN_SETTINGS_REQUEST_EVENT,
  isSettingsSectionId,
  type SettingsNavigationTarget,
} from "../settings-navigation"
import { useOverlaysStore } from "../use-overlays-store"
import { MAIN_WINDOW_LABEL } from "./vault-window-lifecycle"

function normalizeTarget(input: unknown): SettingsNavigationTarget | null {
  if (typeof input !== "object" || input === null) return null
  const { section, moduleId } = input as Partial<SettingsNavigationTarget>
  if (section === undefined || !isSettingsSectionId(section)) return null
  return typeof moduleId === "string" && /^[a-z0-9][a-z0-9._+-]{0,127}$/i.test(moduleId)
    ? { section, moduleId }
    : { section }
}

function reportOpenFailure(error: unknown) {
  logger.warn("settings.open_request_failed", { errorType: errorType(error) })
}

export function useOpenWorkspaceSettings(windowLabel: string, enabled: boolean) {
  const desktop = isTauri()
  const main = windowLabel === MAIN_WINDOW_LABEL
  const openSettings = useCallback(
    (target: SettingsNavigationTarget | null = null) => {
      if (!enabled) return
      if (desktop && !main) {
        // The note window cannot focus or recreate the main window through its capabilities.
        void emit("amby:request-main-settings", target).catch(reportOpenFailure)
      } else {
        useOverlaysStore.getState().openSettings(target)
      }
    },
    [desktop, enabled, main],
  )

  useEffect(() => {
    if (!enabled) return
    const onRequest = (event: Event) => openSettings(normalizeTarget((event as CustomEvent).detail))
    window.addEventListener(OPEN_SETTINGS_REQUEST_EVENT, onRequest)
    return () => window.removeEventListener(OPEN_SETTINGS_REQUEST_EVENT, onRequest)
  }, [enabled, openSettings])

  useEffect(() => {
    if (!enabled || !desktop || !main) return
    let disposed = false
    const stop = adoptAsyncDisposer(
      listen<unknown>("amby:open-main-settings", ({ payload }) => {
        if (!disposed) openSettings(normalizeTarget(payload))
      }),
      reportOpenFailure,
    )
    // A request from a detached note can recreate the main window. The launch URL carries the
    // target until this workspace is mounted. Defer consumption past StrictMode's setup cleanup.
    queueMicrotask(() => {
      if (disposed) return
      const url = new URL(window.location.href)
      const pending = url.searchParams.get("settingsTarget")
      if (pending === null) return
      url.searchParams.delete("settingsTarget")
      window.history.replaceState(window.history.state, "", url)
      try {
        openSettings(normalizeTarget(JSON.parse(pending)))
      } catch (error) {
        reportOpenFailure(error)
      }
    })
    return () => {
      disposed = true
      stop()
    }
  }, [desktop, enabled, main, openSettings])

  return openSettings
}
