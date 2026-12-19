/** Tauri supplies the target at build time. Browser previews use their simulated device. */
export function isMobileShell(): boolean {
  const platform = import.meta.env.AMBY_SHELL_PLATFORM
  if (platform === "android" || platform === "ios") return true
  if (platform === "macos" || platform === "windows" || platform === "linux") return false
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
