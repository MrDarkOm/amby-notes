/**
 * Whether the app runs in a mobile Tauri shell (Android or iOS WebView).
 *
 * Read from the WebView user agent: it is synchronous, needs no IPC command and no plugin, and works
 * the same in tests. The Android System WebView always carries "Android" and WKWebView on iPhone/iPad
 * carries "iPhone" or "iPad"; desktop shells (WebView2, WKWebView on macOS, WebKitGTK) carry none of
 * them. An iPad that asks for a desktop site is not detected, which is acceptable until an iOS shell exists.
 */
export function isMobileShell(): boolean {
  const userAgent = typeof navigator === "undefined" ? "" : (navigator.userAgent ?? "")
  return /Android|iPhone|iPad|iPod/u.test(userAgent)
}
