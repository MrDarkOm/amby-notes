import { getCurrentWindow, type Window } from "@tauri-apps/api/window"
import { LogicalSize } from "@tauri-apps/api/dpi"
import { isMobileShell } from "@/lib/platform"
import { isTauri } from "@/lib/storage"
import { errorType, logger } from "@/lib/logger"
import type { WindowPreferences } from "../app-config"

/**
 * While no vault is open (the welcome wizard, startup, the list of vaults) the main window is
 * small and centred, so its few controls are not lost in a large empty window. Opening a vault
 * gives back the size the person chose. The small size is never saved as theirs: the window-state
 * persistence skips resizes while `isWindowCompact()`.
 */
export const COMPACT_WINDOW_SIZE = { width: 720, height: 560 }

const MAIN_WINDOW_LABEL = "main"

let compact = false

export function isWindowCompact(): boolean {
  return compact
}

function mainWindow() {
  // A mobile shell has one full-screen window: the desktop window calls do not apply there.
  if (!isTauri() || isMobileShell()) return null
  const win = getCurrentWindow()
  return win.label === MAIN_WINDOW_LABEL ? win : null
}

/** Give the window this logical size and put it in the middle of its screen. */
async function resizeCentred(win: Window, width: number, height: number): Promise<void> {
  await win.setSize(new LogicalSize(width, height))
  await win.center()
}

/** Make the main window small and centred (nothing happens when it already is). */
export async function compactWindow(): Promise<void> {
  const win = mainWindow()
  if (!win || compact) return
  compact = true
  try {
    if (await win.isMaximized()) await win.unmaximize()
    await resizeCentred(win, COMPACT_WINDOW_SIZE.width, COMPACT_WINDOW_SIZE.height)
  } catch (error) {
    logger.warn("window_state.compact_failed", { errorType: errorType(error) })
  }
}

/** Give the main window back the person's own size (only after `compactWindow`). */
export async function expandWindow(saved: WindowPreferences): Promise<void> {
  const win = mainWindow()
  if (!win || !compact) return
  try {
    if (saved.maximized) {
      await win.maximize()
    } else {
      await resizeCentred(win, saved.width, saved.height)
    }
  } catch (error) {
    logger.warn("window_state.expand_failed", { errorType: errorType(error) })
  } finally {
    compact = false
  }
}
