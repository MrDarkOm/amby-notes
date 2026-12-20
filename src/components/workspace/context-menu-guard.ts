import { useSettingsStore } from "@/components/workspace/use-settings-store"

/**
 * The one `contextmenu` rule for every window. The system (webview) menu is hidden, unless the
 * Debug switch is on and nothing of Amby's own handled the event: an own menu calls
 * `preventDefault()` in its handler, which runs before this window-level listener.
 */
export function handleContextMenu(
  event: Pick<Event, "defaultPrevented" | "preventDefault">,
  systemMenuEnabled: boolean,
): void {
  if (systemMenuEnabled && !event.defaultPrevented) return
  event.preventDefault()
}

export function installContextMenuGuard(target: Window = window): () => void {
  const listener = (event: MouseEvent) =>
    handleContextMenu(event, useSettingsStore.getState().prefs.systemContextMenu)
  target.addEventListener("contextmenu", listener)
  return () => target.removeEventListener("contextmenu", listener)
}
