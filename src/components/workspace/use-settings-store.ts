import * as React from "react"
import { create } from "zustand"
import { useTheme } from "next-themes"
import { emitTo, listen } from "@tauri-apps/api/event"
import { getCurrentWindow } from "@tauri-apps/api/window"
import { LogicalSize } from "@tauri-apps/api/dpi"
import { setLanguage } from "@/lib/i18n"
import { isMobileShell } from "@/lib/platform"
import { isTauri } from "@/lib/storage"
import { adoptAsyncDisposer } from "@/lib/async-disposable"
import { errorType, logger, configureLogger } from "@/lib/logger"
import {
  APP_FONT_FAMILY,
  EDITOR_CONTENT_WIDTH,
  EDITOR_FONT_SIZE,
  resolveThemePalette,
  themeById,
  type ThemeDefinition,
} from "@/lib/themes"
import { applyPluginThemeOverrides, applyThemeTokensToElement } from "./theme-application"
import {
  DEFAULT_EXPERIMENTAL,
  DEFAULT_PREFS,
  loadSettings,
  loadWorkspaces,
  saveSettingsPatch,
  type AppPreferences,
  type DockPreferences,
  type ExperimentalSettings,
  type WindowPreferences,
} from "./app-config"
import { moduleHost } from "@/lib/modules"
import { compactWindow, isWindowCompact } from "./windows/compact-window"
import { useWindowGlass } from "./windows/use-window-glass"

import {
  DEFAULT_SETTINGS_WINDOW_GEOMETRY,
  normalizeSettingsWindowGeometry,
  type SettingsWindowGeometry,
} from "./settings/settings-window-geometry"

interface SettingsStore {
  prefs: AppPreferences
  devChannel: boolean
  experimental: ExperimentalSettings
  themes: ThemeDefinition[]
  hydrated: boolean
  lastSaveError: Error | null
  settingsWindowGeometry: SettingsWindowGeometry
  setSettingsWindowGeometry: (geometry: SettingsWindowGeometry) => Promise<void>
  hydrate: () => Promise<void>
  /** Shallow-merge a patch into prefs and persist. Nested objects (editor,
   *  startup) must be passed whole by the caller. */
  setPrefs: (patch: Partial<AppPreferences>) => Promise<void>
  /** Merge a dock patch into the docks as they are now, not as a render saw them, so two quick
   *  changes of different fields both stay. */
  setDockPrefs: (patch: Partial<DockPreferences>) => Promise<void>
  /** Updates feature gates without implicitly enabling a module. */
  setExperimental: (patch: Partial<ExperimentalSettings>) => Promise<void>
  /** Replaces the validated global library of imported themes. */
  setThemes: (themes: ThemeDefinition[]) => Promise<void>
}

const PREFERENCES_CHANGED_EVENT = "amby:preferences-changed"
const MAIN_WINDOW_LABEL = "main"

let settingsGeometryWrite = Promise.resolve()
let windowStateFlusher: (() => Promise<void>) | null = null

/** Flushes the latest native window dimensions before the close lifecycle destroys the window. */
export async function flushWindowStatePersistence(): Promise<void> {
  await Promise.all([windowStateFlusher?.(), settingsGeometryWrite])
}

interface PreferencesChangedPayload {
  prefs?: AppPreferences
  experimental?: ExperimentalSettings
  themes?: ThemeDefinition[]
}

/** The cause of a failed save as an `Error`; a thing that was not one is not turned into text. */
function asError(cause: unknown): Error {
  return cause instanceof Error ? cause : new Error("settingsSaveFailed")
}

function broadcastPreferences(payload: PreferencesChangedPayload): void {
  if (!isTauri() || getCurrentWindow().label === MAIN_WINDOW_LABEL) return
  void emitTo<PreferencesChangedPayload>("main", PREFERENCES_CHANGED_EVENT, payload).catch(
    (error) => {
      logger.warn("settings.preferences_broadcast_failed", { errorType: errorType(error) })
    },
  )
}

export const useSettingsStore = create<SettingsStore>((set, get) => ({
  prefs: DEFAULT_PREFS,
  devChannel: false,
  experimental: DEFAULT_EXPERIMENTAL,
  themes: [],
  hydrated: false,
  lastSaveError: null,
  settingsWindowGeometry: DEFAULT_SETTINGS_WINDOW_GEOMETRY,
  hydrate: async () => {
    if (get().hydrated) return
    const s = await loadSettings()
    if (s.prefs.debug) {
      configureLogger(s.prefs.debug)
    }
    moduleHost.setThirdPartyPluginsEnabled(s.prefs.thirdPartyPluginsEnabled)
    set({
      prefs: s.prefs,
      settingsWindowGeometry: normalizeSettingsWindowGeometry(s.settingsWindowGeometry),
      devChannel: s.devChannel === true,
      experimental: s.experimental,
      themes: s.themeLibrary?.themes ?? [],
      hydrated: true,
    })
  },
  setSettingsWindowGeometry: (settingsWindowGeometry) => {
    set({ settingsWindowGeometry })
    const write = saveSettingsPatch({ settingsWindowGeometry })
    // The global settings writer has already reported any failure to the open Settings dialog.
    settingsGeometryWrite = write.catch(() => {})
    return write
  },
  setPrefs: async (patch) => {
    // A store that has not read the file yet holds defaults, and writing those back would reset
    // every setting the author made (the theme, the tree colours) on the next panel drag.
    if (!get().hydrated) await get().hydrate()
    const previousPrefs = get().prefs
    const prefs = { ...previousPrefs, ...patch }
    if (prefs.debug) {
      configureLogger(prefs.debug)
    }
    moduleHost.setThirdPartyPluginsEnabled(prefs.thirdPartyPluginsEnabled)
    set({ prefs, lastSaveError: null })
    try {
      await saveSettingsPatch({ prefs })
      broadcastPreferences({ prefs })
    } catch (err) {
      set((state) => ({
        prefs:
          patch.devtools !== undefined && state.prefs.devtools === prefs.devtools
            ? { ...state.prefs, devtools: previousPrefs.devtools }
            : state.prefs,
        lastSaveError: asError(err),
      }))
      throw err
    }
  },
  setDockPrefs: async (patch) => {
    if (!get().hydrated) await get().hydrate()
    await get().setPrefs({ docks: { ...get().prefs.docks, ...patch } })
  },
  setExperimental: async (patch) => {
    if (!get().hydrated) await get().hydrate()
    const experimental = { ...get().experimental, ...patch }
    set({ experimental, lastSaveError: null })
    try {
      await saveSettingsPatch({ experimental })
      broadcastPreferences({ experimental })
    } catch (err) {
      set({ lastSaveError: asError(err) })
      throw err
    }
  },
  setThemes: async (themes) => {
    if (!get().hydrated) await get().hydrate()
    set({ lastSaveError: null })
    try {
      await saveSettingsPatch({ installedThemes: themes })
      set({ themes })
      broadcastPreferences({ themes })
    } catch (err) {
      set({ lastSaveError: asError(err) })
      throw err
    }
  },
}))

/**
 * Hydrates the settings store once, then reflects preferences onto the DOM:
 * theme (next-themes), accent (data-accent → CSS vars in themes/tokens/color.css), font size
 * (--app-font-scale / --editor-font-size), density (data-density) and i18n language. Must be
 * mounted inside ThemeProvider. Returns whether hydration has completed.
 */
export function useApplyPreferences(): boolean {
  const prefs = useSettingsStore((s) => s.prefs)
  const themes = useSettingsStore((s) => s.themes)
  const hydrated = useSettingsStore((s) => s.hydrated)
  const [applied, setApplied] = React.useState(false)
  const { setTheme, systemTheme, resolvedTheme } = useTheme()
  const theme = themeById(prefs.theme, themes)
  const palette = resolveThemePalette(theme, systemTheme)
  useWindowGlass(
    prefs.glassEffects,
    hydrated,
    prefs.glassStyle,
    resolvedTheme === "dark" ? "dark" : resolvedTheme === "light" ? "light" : undefined,
  )

  React.useEffect(() => {
    void useSettingsStore.getState().hydrate()
  }, [])

  React.useEffect(() => {
    if (!isTauri()) return
    return adoptAsyncDisposer(
      listen<PreferencesChangedPayload>(PREFERENCES_CHANGED_EVENT, (event) => {
        const patch: Partial<Pick<SettingsStore, "prefs" | "experimental" | "themes">> = {}
        if (event.payload.prefs) {
          patch.prefs = event.payload.prefs
          if (event.payload.prefs.debug) {
            configureLogger(event.payload.prefs.debug)
          }
          moduleHost.setThirdPartyPluginsEnabled(event.payload.prefs.thirdPartyPluginsEnabled)
        }
        if (event.payload.experimental) patch.experimental = event.payload.experimental
        if (event.payload.themes) patch.themes = event.payload.themes
        useSettingsStore.setState(patch)
      }),
    )
  }, [])

  React.useEffect(() => {
    if (!hydrated) return
    let cancelled = false
    const root = document.documentElement
    root.dataset.accent = prefs.accent
    root.dataset.glassEffects = String(prefs.glassEffects)
    root.dataset.glassStyle = prefs.glassStyle
    root.dataset.density = prefs.density
    root.dataset.rainbowTree = String(prefs.rainbowTree)
    root.dataset.treeGuides = String(prefs.treeGuides)
    root.dataset.fontScale = prefs.fontScale
    root.style.setProperty("--app-font-family", APP_FONT_FAMILY[prefs.fontFamily])
    root.style.removeProperty("font-size")
    root.style.setProperty("--app-font-scale", String(prefs.fontSize / 100))
    root.style.setProperty("--editor-font-size", EDITOR_FONT_SIZE)
    root.style.setProperty("--content-max-width", EDITOR_CONTENT_WIDTH[prefs.editor.contentWidth])
    setTheme(theme.mode)
    root.dataset.ambyTheme = theme.id
    const appliedTokens = applyThemeTokensToElement(root.style, palette, prefs)
    // Keep the early bootstrap in sync so a Vite/Tauri full reload starts in
    // the same light/dark mode instead of exposing an unstyled white canvas.
    try {
      localStorage.setItem("amby:theme-mode", theme.mode)
      const surface = appliedTokens["--color-surface"] ?? ""
      const background = surface.startsWith("var(")
        ? getComputedStyle(root).getPropertyValue("--color-surface").trim()
        : surface
      localStorage.setItem("amby:theme-background:v2", background)
      localStorage.setItem("theme", theme.mode)
    } catch {
      // Storage can be unavailable in restricted browser contexts.
    }
    void setLanguage(prefs.language).finally(() => {
      if (!cancelled) setApplied(true)
    })
    return () => {
      cancelled = true
    }
  }, [hydrated, palette, prefs, setTheme, theme])

  React.useEffect(() => {
    if (!hydrated) return
    const style = document.documentElement.style
    const apply = () =>
      applyPluginThemeOverrides(
        style,
        "plugins" in palette ? palette : {},
        moduleHost.getActivePluginTokens(),
      )
    apply()
    const unsubscribe = moduleHost.subscribePluginTokens(apply)
    return () => {
      unsubscribe()
      applyPluginThemeOverrides(style, {}, new Map())
    }
  }, [hydrated, palette])

  return hydrated && applied
}

/**
 * Restores the main window once preferences are ready and keeps its logical
 * size in the global settings file. The native close lifecycle calls the
 * exported flusher so a resize followed immediately by close is not lost.
 */
export function useWindowStatePersistence(enabled: boolean): boolean {
  const active = enabled && !isMobileShell()
  const hydrated = useSettingsStore((s) => s.hydrated)
  const setPrefs = useSettingsStore((s) => s.setPrefs)
  const [restored, setRestored] = React.useState(!active)

  React.useEffect(() => {
    if (!active) {
      setRestored(true)
      return
    }
    if (!hydrated) {
      setRestored(false)
      return
    }
    if (!isTauri()) {
      setRestored(true)
      return
    }

    let cancelled = false
    const win = getCurrentWindow()
    if (win.label !== MAIN_WINDOW_LABEL) {
      setRestored(true)
      return () => {
        cancelled = true
      }
    }
    void (async () => {
      try {
        const { prefs } = useSettingsStore.getState()
        // No vault will open on its own (first launch, no last vault, or reopening is off): the
        // window starts small and stays so until a vault opens (see use-compact-window).
        const reopens =
          prefs.onboarding.completed &&
          prefs.startup.reopenLastVault &&
          Boolean((await loadWorkspaces()).lastOpened)
        if (!reopens) {
          await compactWindow()
          return
        }
        const saved = prefs.window
        const currentlyMaximized = await win.isMaximized()
        if (saved.maximized) {
          if (!currentlyMaximized) await win.maximize()
        } else {
          if (currentlyMaximized) await win.unmaximize()
          await win.setSize(new LogicalSize(saved.width, saved.height))
          // The position is not kept between launches: the window opens in the middle of its screen.
          await win.center()
        }
      } catch (error) {
        logger.warn("window_state.restore_failed", { errorType: errorType(error) })
      } finally {
        if (!cancelled) setRestored(true)
      }
    })()

    return () => {
      cancelled = true
    }
  }, [active, hydrated])

  React.useEffect(() => {
    if (!active || !hydrated || !restored || !isTauri()) return

    const win = getCurrentWindow()
    if (win.label !== MAIN_WINDOW_LABEL) return
    let disposed = false
    let saveTimer: ReturnType<typeof setTimeout> | undefined
    let pending: Partial<WindowPreferences> | null = null

    function mergeAndPersist(patch: Partial<WindowPreferences>): Promise<void> {
      const current = useSettingsStore.getState().prefs.window
      const next: WindowPreferences = { ...current, ...patch }
      if (
        next.width === current.width &&
        next.height === current.height &&
        next.leftPanelWidth === current.leftPanelWidth &&
        next.rightPanelWidth === current.rightPanelWidth &&
        next.maximized === current.maximized
      )
        return Promise.resolve()
      return setPrefs({ window: next }).catch((error) => {
        logger.warn("window_state.save_failed", { errorType: errorType(error) })
      })
    }

    async function readCurrentState(): Promise<Partial<WindowPreferences>> {
      const [size, scaleFactor, maximized] = await Promise.all([
        win.innerSize(),
        win.scaleFactor(),
        win.isMaximized(),
      ])
      if (maximized) return { maximized: true }
      return {
        width: Math.round(size.width / scaleFactor),
        height: Math.round(size.height / scaleFactor),
        maximized: false,
      }
    }

    // The size is read when the save is due, not taken from the event: a resize reported late
    // (after the window left its compact size) must not save a size the window no longer has.
    function schedule() {
      if (saveTimer) clearTimeout(saveTimer)
      saveTimer = setTimeout(() => {
        saveTimer = undefined
        if (disposed || isWindowCompact()) return
        void readCurrentState()
          .then((current) => {
            const next = { ...pending, ...current }
            pending = null
            if (!disposed && !isWindowCompact()) return mergeAndPersist(next)
          })
          .catch((error) =>
            logger.warn("window_state.read_size_failed", { errorType: errorType(error) }),
          )
      }, 250)
    }

    const onResized = () => {
      // The compact window of the start screens is not the person's size.
      if (isWindowCompact()) return
      schedule()
    }

    const cleanupResize = adoptAsyncDisposer(win.onResized(onResized), (error) =>
      logger.warn("window_state.resize_listen_failed", { errorType: errorType(error) }),
    )

    const flush = async () => {
      if (saveTimer) {
        clearTimeout(saveTimer)
        saveTimer = undefined
      }
      if (isWindowCompact()) return
      try {
        const current = await readCurrentState()
        const latest = { ...pending, ...current }
        pending = null
        if (!disposed) await mergeAndPersist(latest)
      } catch (error) {
        logger.warn("window_state.flush_failed", { errorType: errorType(error) })
      }
    }
    windowStateFlusher = flush

    return () => {
      disposed = true
      if (saveTimer) clearTimeout(saveTimer)
      if (windowStateFlusher === flush) windowStateFlusher = null
      cleanupResize()
    }
  }, [active, hydrated, restored, setPrefs])

  return !active || !hydrated || restored
}
