/** Tauri supplies the target at build time. Browser previews use their simulated device. */
export function isMobileShell(): boolean {
  const platform = import.meta.env.AMBY_SHELL_PLATFORM
  if (platform === "android" || platform === "ios") return true
  if (platform === "darwin" || platform === "windows" || platform === "linux") return false
  const userAgent = typeof navigator === "undefined" ? "" : (navigator.userAgent ?? "")
  return /Android|iPhone|iPad|iPod/u.test(userAgent)
}

/** The Android app (or an Android browser preview): the only place with the Keystore-backed secure storage. */
export function isAndroidShell(): boolean {
  const platform = import.meta.env.AMBY_SHELL_PLATFORM
  if (platform === "android") return true
  if (platform) return false
  const userAgent = typeof navigator === "undefined" ? "" : (navigator.userAgent ?? "")
  return /Android/u.test(userAgent)
}

/** macOS, by the same sign the editor library uses for Cmd or Ctrl. */
export function isMacHost(): boolean {
  return typeof navigator !== "undefined" && /Mac/i.test(navigator.platform ?? "")
}

/** Native browser support on desktop operating systems. */
export function isWebTabPlatformSupported(): boolean {
  const target = import.meta.env.AMBY_SHELL_PLATFORM
  if (target) return target === "darwin" || target === "windows"
  return (
    typeof navigator !== "undefined" &&
    !isMobileShell() &&
    /Mac|Win/u.test(navigator.platform ?? "")
  )
}

/**
 * A press that opens the context menu: the right button, or Ctrl and a click on macOS only.
 * Elsewhere Ctrl and a click is what Cmd and a click is on macOS (open a link).
 */
export function isContextMenuPress(event: Pick<MouseEvent, "button" | "ctrlKey">): boolean {
  return event.button === 2 || (event.button === 0 && event.ctrlKey && isMacHost())
}
