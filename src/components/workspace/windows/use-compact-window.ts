import * as React from "react"
import { useSettingsStore } from "../use-settings-store"
import { compactWindow, expandWindow } from "./compact-window"

/**
 * The main window is compact while no vault is open and takes the person's size when one opens.
 * Before startup has decided which vault opens, the size chosen at restore stays.
 */
export function useCompactWindow(vault: string | null, startupResolved: boolean): void {
  React.useEffect(() => {
    if (!startupResolved) return
    if (vault) void expandWindow(useSettingsStore.getState().prefs.window)
    else void compactWindow()
  }, [startupResolved, vault])
}
