import * as React from "react"
import { isAndroidShell } from "@/lib/platform"
import { errorType, logger } from "@/lib/logger"
import { resolveBack, type BackAction, type BackState } from "./back-stack"
import { useOverlaysStore } from "../use-overlays-store"
import { useMobileKeyboardStore } from "./keyboard-store"
import { KEYBOARD_MIN_SHRINK_PX } from "./keyboard-viewport"
import { useMobileShellStore } from "./use-mobile-shell-store"

const OVERLAY_SELECTOR =
  '[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"],[data-mobile-panel] [data-section-list]'
const OWN_LAYER_SELECTOR =
  ".amby-mobile-sheet,[data-mobile-panel],[data-mobile-tabs-overview],[data-mobile-new-tab]"
interface NativeBridge {
  moveToBackground?: () => void
  /** "top,bottom" system-bar heights in CSS pixels (see native-insets.ts). */
  insets?: () => string
  /** `light` = the bars lie on a light background, so their icons must be dark. */
  setSystemBarsLight?: (light: boolean) => void
  /** Returns active Android launcher icon alias ID. */
  appIcon?: () => string
  /** Switches active Android launcher icon alias. */
  setAppIcon?: (iconId: string) => void
}

declare global {
  interface Window {
    /** Injected by MainActivity (Android only). */
    AmbyAndroid?: NativeBridge
  }
}

function isEditable(el: Element | null): el is HTMLElement {
  if (!(el instanceof HTMLElement)) return false
  return el.isContentEditable || el.matches("input,textarea,select")
}

/** Android resizes the whole content view for the IME. Browsers may shrink only the visual viewport. */
function isSoftKeyboardOpen(): boolean {
  if (!isEditable(document.activeElement)) return false
  if (useMobileKeyboardStore.getState().panel) return true
  const visible = window.visualViewport?.height ?? window.innerHeight
  return (
    useMobileKeyboardStore.getState().shrunk ||
    (visible > 0 && window.innerHeight - visible >= KEYBOARD_MIN_SHRINK_PX)
  )
}

/** The section chooser and Radix popups handle Escape before their parent panel closes. */
function hasOpenOverlay(): boolean {
  return [...document.querySelectorAll(OVERLAY_SELECTOR)].some(
    (el) => !el.matches(OWN_LAYER_SELECTOR) && el.getAttribute("data-state") !== "closed",
  )
}

export interface BackShell {
  panelOpen: boolean
  closePanel: () => void
  canGoBack: boolean
  goBack: () => void
}

function readBackState(shell: Pick<BackShell, "panelOpen" | "canGoBack">): BackState {
  const store = useMobileShellStore.getState()
  return {
    keyboardOpen: isSoftKeyboardOpen(),
    overlayOpen: hasOpenOverlay(),
    searchOpen: useOverlaysStore.getState().searchOpen,
    tabMenuOpen: store.tabMenuKey !== null,
    sheetOpen: store.activeSheet !== null,
    panelOpen: shell.panelOpen,
    pathExpanded: store.pathExpanded,
    canGoBack: shell.canGoBack,
  }
}

/** Radix layers dismiss on Escape and only the topmost one reacts, so one key closes one layer. */
function pressEscape() {
  document.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
  )
}

export function performBack(shell: BackShell): BackAction {
  const store = useMobileShellStore.getState()
  const state = readBackState(shell)
  if (!state.keyboardOpen && !state.overlayOpen) {
    if (store.newTabOpen) {
      store.closeNewTab()
      return "close-sheet"
    }
    if (store.tabsOverviewOpen) {
      store.closeTabsOverview()
      return "close-sheet"
    }
    if (store.activeSheet === "templates") {
      store.openSheet("create")
      return "close-sheet"
    }
    if (store.settingsSection !== null) {
      if (store.settingsSection !== "root") store.openSettings("root")
      else store.closeSettings()
      return "close-sheet"
    }
  }
  const action = resolveBack(state)
  switch (action) {
    case "dismiss-keyboard":
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
      break
    case "dismiss-overlay":
      pressEscape()
      break
    case "close-search":
      useOverlaysStore.getState().setSearchOpen(false)
      break
    case "close-tab-menu":
      store.setTabMenuKey(null)
      break
    case "close-sheet":
      store.closeSheet()
      break
    case "close-panel":
      shell.closePanel()
      break
    case "collapse-path":
      store.setPathExpanded(false)
      break
    case "history-back":
      shell.goBack()
      break
    case "background":
      window.AmbyAndroid?.moveToBackground?.()
      break
  }
  return action
}

/**
 * Android Back for the mobile shell. While mounted, Tauri hands every Back press to JS (the native
 * default only runs when no listener exists, which is also the fallback before the web view loads).
 * The activity is never finished: at the root MainActivity moves the task to the background.
 */
export function useAndroidBack(shell: BackShell) {
  const latest = React.useRef(shell)
  latest.current = shell
  React.useEffect(() => {
    if (!isAndroidShell() || !("__TAURI_INTERNALS__" in window)) return
    let cancelled = false
    let unregister: (() => Promise<void>) | null = null
    const release = (remove: () => Promise<void>) => {
      void remove().catch((error) =>
        logger.debug("android_back.unregister_failed", { errorType: errorType(error) }),
      )
    }
    void import("@tauri-apps/api/app")
      .then(({ onBackButtonPress }) =>
        onBackButtonPress(() => {
          if (!cancelled) performBack(latest.current)
        }),
      )
      .then((listener) => {
        const remove = () => listener.unregister()
        if (cancelled) release(remove)
        else unregister = remove
      })
      // The Activity keeps its native background fallback if the plugin cannot register.
      .catch((error) => logger.warn("android_back.listen_failed", { errorType: errorType(error) }))
    return () => {
      cancelled = true
      if (unregister) release(unregister)
    }
  }, [])
}
