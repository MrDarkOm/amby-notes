/** The web tab as a tab kind: its address is the file id, and it is never saved in the session. */
export const WEB_TAB_PREFIX = "__web__:"

export const webTabAddress = (fileId: string): string => fileId.slice(WEB_TAB_PREFIX.length)

/** Title shown on a web tab: the host of the loaded page, or `fallback` while empty. */
export function webTabTitle(address: string, fallback: string): string {
  if (!address) return fallback
  try {
    return new URL(address).host || fallback
  } catch {
    return fallback
  }
}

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

/** A search query that is plainly an address: a scheme, a dotted domain or localhost. */
export function searchedAddress(text: string): string | null {
  const value = text.trim()
  const address = typedAddress(value)
  if (!address) return null
  const plain =
    /^https?:\/\//iu.test(value) || /^(localhost|[^/?#:]+\.\p{L}{2,})([:/?#]|$)/iu.test(value)
  return plain ? address : null
}
