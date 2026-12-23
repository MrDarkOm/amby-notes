/**
 * Selective WebView `localStorage` cleanup for Settings → About → "Start over".
 *
 * Never calls `localStorage.clear()`:
 * - Refuses while any `amby:recovery-draft:*` entry exists (the person must restore or discard it first).
 * - Removes only Amby's own known preference keys and prefixes.
 * - Preserves module-related keys (`amby:module-version-history`, `amby:module-quarantine`, `amby:safe-mode`),
 *   browser-mode vault keys, and any unknown keys.
 */

const RECOVERY_DRAFT_PREFIX = "amby:recovery-draft:"

const KNOWN_PREFERENCE_KEYS: ReadonlySet<string> = new Set([
  "theme",
  "amby:theme-mode",
  "amby:theme-background",
  "amby:theme-background:v2",
  // Pre-tier migration keys read by app-config.ts when global JSON files are absent
  "amby:vault",
  "amby:vaults",
  "amby:tooltip-delay-ms",
  "amby:active-preset:v1",
  "amby:panel-buttons:v1",
  "amby:active-views:v1",
  "amby:icons",
  // Workspace / UI preferences persisted in localStorage
  "amby:tree-type-filter",
  "amby:tree-sort",
  "amby:favorites-section-open",
  "amby:tags-sort",
  "amby:help-shortcuts-collapsed",
  "amby:canvas:minimap",
  "amby:creative-workshop",
  "amby:creative-scope",
  "amby:db-last-views",
  "amby:db-view-display-modes",
  "amby-db-side-peek-width",
  "amby:notices-hidden",
  "amby:history-max-copies",
  "amby:history-disabled",
  "amby.customEmoji.v2",
  "amby.customEmoji.v1",
])

const KNOWN_PREFERENCE_PREFIXES: readonly string[] = [
  "amby:tree-order:",
  "amby:canvas:minimap:",
  "amby:note-pages:v1:",
  "amby:database:initial-presentation:",
  "amby-info-panel-hidden-props:",
  // Pre-tier per-vault session migration keys
  "amby:tabs:",
  "amby:favorites:",
  "amby:view-modes:",
  "amby:locked:",
]

function isKnownPreferenceKey(key: string): boolean {
  return (
    KNOWN_PREFERENCE_KEYS.has(key) ||
    KNOWN_PREFERENCE_PREFIXES.some((prefix) => key.startsWith(prefix))
  )
}

/** True when any recovery draft key (`amby:recovery-draft:*`) is present in WebView `localStorage`. */
export function hasLocalStorageRecoveryDrafts(): boolean {
  if (typeof localStorage === "undefined") return false
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)
      if (key && key.startsWith(RECOVERY_DRAFT_PREFIX)) return true
    }
    return false
  } catch {
    // If localStorage cannot be inspected safely, fail closed and refuse cleanup.
    return true
  }
}

/**
 * Removes only Amby's known preference keys from WebView `localStorage`.
 * Returns `false` without removing anything if any recovery draft exists.
 */
export function clearKnownAmbyLocalStorageKeys(): boolean {
  if (typeof localStorage === "undefined") return true
  if (hasLocalStorageRecoveryDrafts()) return false
  try {
    const toRemove: string[] = []
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)
      if (key && isKnownPreferenceKey(key)) toRemove.push(key)
    }
    for (const key of toRemove) {
      localStorage.removeItem(key)
    }
    return true
  } catch {
    // Storage access unavailable in restricted context; nothing else to clean here.
    return false
  }
}
