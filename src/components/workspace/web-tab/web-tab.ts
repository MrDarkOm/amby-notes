/** The web tab as a tab kind: its address is the file id, and it is never saved in the session. */
export const WEB_TAB_PREFIX = "__web__:"

export const webTabAddress = (fileId: string): string => fileId.slice(WEB_TAB_PREFIX.length)

/** What a person types in the address bar; `null` when it cannot be a web page. */
export function typedAddress(text: string): string | null {
  const value = text.trim()
  if (!value || /\s/u.test(value)) return null
  const address = /^[a-z][a-z0-9+.-]*:(?!\d)/iu.test(value) ? value : `https://${value}`
  try {
    const url = new URL(address)
    if (url.protocol !== "http:" && url.protocol !== "https:") return null
    return url.username || url.password ? null : url.href
  } catch {
    return null
  }
}

/** The prototype: development builds, the main window, macOS and Windows. */
export function webTabSupported(platform: string): boolean {
  return /Mac|Win/u.test(platform)
}
