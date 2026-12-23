// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest"
import { clearKnownAmbyLocalStorageKeys, hasLocalStorageRecoveryDrafts } from "./start-over-storage"

beforeEach(() => {
  localStorage.clear()
})

describe("Start over WebView localStorage cleanup", () => {
  it("detects any recovery draft key and refuses to clear localStorage while one exists", () => {
    localStorage.setItem("amby:theme-mode", "dark")
    localStorage.setItem(
      "amby:recovery-draft:%2Fvault%2FNote.md",
      JSON.stringify({ content: "draft", savedAt: Date.now() }),
    )

    expect(hasLocalStorageRecoveryDrafts()).toBe(true)
    expect(clearKnownAmbyLocalStorageKeys()).toBe(false)
    expect(localStorage.getItem("amby:theme-mode")).toBe("dark")
    expect(localStorage.getItem("amby:recovery-draft:%2Fvault%2FNote.md")).not.toBeNull()
  })

  it("removes only known Amby preference keys and keeps module, vault, and unknown keys", () => {
    // Known preference keys & prefixes that MUST be removed
    localStorage.setItem("theme", "dark")
    localStorage.setItem("amby:theme-mode", "dark")
    localStorage.setItem("amby:theme-background", "0 0% 18%")
    localStorage.setItem("amby:theme-background:v2", "hsl(0 0% 18%)")
    localStorage.setItem("amby:vault", "/vault")
    localStorage.setItem("amby:vaults", "[]")
    localStorage.setItem("amby:tooltip-delay-ms", "200")
    localStorage.setItem("amby:active-preset:v1", "default")
    localStorage.setItem("amby:panel-buttons:v1", "[]")
    localStorage.setItem("amby:active-views:v1", "{}")
    localStorage.setItem("amby:tree-type-filter", "[]")
    localStorage.setItem("amby:tree-sort", '{"key":"name","direction":"asc"}')
    localStorage.setItem("amby:tree-order:/vault", "{}")
    localStorage.setItem("amby:favorites-section-open", "false")
    localStorage.setItem("amby:tags-sort", "count")
    localStorage.setItem("amby:help-shortcuts-collapsed", "1")
    localStorage.setItem("amby:canvas:minimap", "true")
    localStorage.setItem("amby:canvas:minimap:/vault/board.canvas", "false")
    localStorage.setItem("amby:creative-workshop", "{}")
    localStorage.setItem("amby:db-last-views", "{}")
    localStorage.setItem("amby:db-view-display-modes", "{}")
    localStorage.setItem("amby-db-side-peek-width", "520")
    localStorage.setItem("amby:database:initial-presentation:db-1", "1")
    localStorage.setItem('amby:note-pages:v1:["","n1"]', "pages")
    localStorage.setItem("amby-info-panel-hidden-props:vault", "[]")
    localStorage.setItem("amby.customEmoji.v2", "[]")

    // Module-related keys that MUST stay
    localStorage.setItem("amby:module-version-history", '{"m":["1.0.0"]}')
    localStorage.setItem("amby:module-quarantine", "[]")
    localStorage.setItem("amby:safe-mode", "false")

    // Unknown keys that MUST stay
    localStorage.setItem("unrelated-app-key", "keep-me")
    localStorage.setItem("amby:unknown-future-key", "keep-me-too")

    expect(hasLocalStorageRecoveryDrafts()).toBe(false)
    expect(clearKnownAmbyLocalStorageKeys()).toBe(true)

    // Known preference keys removed
    expect(localStorage.getItem("theme")).toBeNull()
    expect(localStorage.getItem("amby:theme-mode")).toBeNull()
    expect(localStorage.getItem("amby:theme-background")).toBeNull()
    expect(localStorage.getItem("amby:theme-background:v2")).toBeNull()
    expect(localStorage.getItem("amby:vault")).toBeNull()
    expect(localStorage.getItem("amby:vaults")).toBeNull()
    expect(localStorage.getItem("amby:tree-sort")).toBeNull()
    expect(localStorage.getItem("amby:tree-order:/vault")).toBeNull()
    expect(localStorage.getItem("amby:canvas:minimap:/vault/board.canvas")).toBeNull()
    expect(localStorage.getItem('amby:note-pages:v1:["","n1"]')).toBeNull()
    expect(localStorage.getItem("amby-info-panel-hidden-props:vault")).toBeNull()
    expect(localStorage.getItem("amby-db-side-peek-width")).toBeNull()
    expect(localStorage.getItem("amby.customEmoji.v2")).toBeNull()

    // Module keys and unknown keys survived
    expect(localStorage.getItem("amby:module-version-history")).toBe('{"m":["1.0.0"]}')
    expect(localStorage.getItem("amby:module-quarantine")).toBe("[]")
    expect(localStorage.getItem("amby:safe-mode")).toBe("false")
    expect(localStorage.getItem("unrelated-app-key")).toBe("keep-me")
    expect(localStorage.getItem("amby:unknown-future-key")).toBe("keep-me-too")
  })
})
