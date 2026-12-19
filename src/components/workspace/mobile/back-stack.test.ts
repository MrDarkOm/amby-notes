import { describe, expect, it } from "vitest"
import { resolveBack, type BackState } from "./back-stack"

const ROOT: BackState = {
  keyboardOpen: false,
  overlayOpen: false,
  searchOpen: false,
  tabMenuOpen: false,
  sheetOpen: false,
  panelOpen: false,
  pathExpanded: false,
  canGoBack: false,
}

describe("resolveBack", () => {
  it("sends the app to the background at the root", () => {
    expect(resolveBack(ROOT)).toBe("background")
  })

  it("walks the stack in order, one level per press", () => {
    const order: BackState = {
      keyboardOpen: true,
      overlayOpen: true,
      searchOpen: true,
      tabMenuOpen: true,
      sheetOpen: true,
      panelOpen: true,
      pathExpanded: true,
      canGoBack: true,
    }
    const keys = [
      ["keyboardOpen", "dismiss-keyboard"],
      ["overlayOpen", "dismiss-overlay"],
      ["searchOpen", "close-search"],
      ["tabMenuOpen", "close-tab-menu"],
      ["sheetOpen", "close-sheet"],
      ["panelOpen", "close-panel"],
      ["pathExpanded", "collapse-path"],
      ["canGoBack", "history-back"],
    ] as const
    let state = order
    for (const [key, action] of keys) {
      expect(resolveBack(state)).toBe(action)
      state = { ...state, [key]: false }
    }
    expect(resolveBack(state)).toBe("background")
  })

  it.each([
    ["keyboardOpen", "dismiss-keyboard"],
    ["overlayOpen", "dismiss-overlay"],
    ["searchOpen", "close-search"],
    ["tabMenuOpen", "close-tab-menu"],
    ["sheetOpen", "close-sheet"],
    ["panelOpen", "close-panel"],
    ["pathExpanded", "collapse-path"],
    ["canGoBack", "history-back"],
  ] as const)("resolves %s alone to %s", (key, action) => {
    expect(resolveBack({ ...ROOT, [key]: true })).toBe(action)
  })

  it("never resolves to anything that finishes the activity", () => {
    for (let mask = 0; mask < 256; mask++) {
      const keys = Object.keys(ROOT) as (keyof BackState)[]
      const state = Object.fromEntries(keys.map((k, i) => [k, Boolean(mask & (1 << i))]))
      expect([
        "dismiss-keyboard",
        "dismiss-overlay",
        "close-search",
        "close-tab-menu",
        "close-sheet",
        "close-panel",
        "collapse-path",
        "history-back",
        "background",
      ]).toContain(resolveBack(state as unknown as BackState))
    }
  })
})
