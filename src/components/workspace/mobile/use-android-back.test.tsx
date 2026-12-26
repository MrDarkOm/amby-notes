// @vitest-environment happy-dom
import { cleanup, render, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const tauri = vi.hoisted(() => ({
  handler: null as null | (() => void),
  unregister: vi.fn(() => Promise.resolve()),
  onBackButtonPress: vi.fn(),
}))
vi.mock("@tauri-apps/api/app", () => ({
  onBackButtonPress: (cb: () => void) => {
    tauri.onBackButtonPress()
    tauri.handler = cb
    return Promise.resolve({ unregister: tauri.unregister })
  },
}))

import { performBack, useAndroidBack, type BackShell } from "./use-android-back"
import { useMobileKeyboardStore } from "./keyboard-store"
import { useMobileShellStore } from "./use-mobile-shell-store"

function shell(overrides: Partial<BackShell> = {}): BackShell {
  return {
    panelOpen: false,
    closePanel: vi.fn(),
    canGoBack: false,
    goBack: vi.fn(),
    ...overrides,
  }
}

function Harness({ value }: { value: BackShell }) {
  useAndroidBack(value)
  return null
}

describe("performBack", () => {
  beforeEach(() => {
    useMobileShellStore.getState().reset()
    window.AmbyAndroid = { moveToBackground: vi.fn() }
  })
  afterEach(() => {
    document.body.innerHTML = ""
    delete window.AmbyAndroid
  })

  it("goes to the background at the root and never anywhere else", () => {
    expect(performBack(shell())).toBe("background")
    expect(window.AmbyAndroid?.moveToBackground).toHaveBeenCalledTimes(1)
  })

  it("dismisses the section chooser before closing its drawer", () => {
    const s = shell({ panelOpen: true })
    document.body.innerHTML = '<div data-mobile-panel="left"><div data-section-list></div></div>'
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") document.querySelector("[data-section-list]")?.remove()
    }
    document.addEventListener("keydown", onEscape, { once: true })
    expect(performBack(s)).toBe("dismiss-overlay")
    expect(s.closePanel).not.toHaveBeenCalled()
    expect(performBack(s)).toBe("close-panel")
  })

  it("closes a sheet before the panel, path and history", () => {
    const s = shell({ panelOpen: true, canGoBack: true })
    useMobileShellStore.getState().openSheet("menu")
    useMobileShellStore.getState().setPathExpanded(false)
    expect(performBack(s)).toBe("close-sheet")
    expect(useMobileShellStore.getState().activeSheet).toBeNull()
    expect(performBack(s)).toBe("close-panel")
    expect(s.closePanel).toHaveBeenCalledTimes(1)
  })

  it("collapses the path, then goes back in note history", () => {
    useMobileShellStore.getState().setPathExpanded(true)
    const s = shell({ canGoBack: true })
    expect(performBack(s)).toBe("collapse-path")
    expect(useMobileShellStore.getState().pathExpanded).toBe(false)
    expect(performBack(s)).toBe("history-back")
    expect(s.goBack).toHaveBeenCalledTimes(1)
    expect(window.AmbyAndroid?.moveToBackground).not.toHaveBeenCalled()
  })

  it("closes the tab chip menu", () => {
    useMobileShellStore.getState().setTabMenuKey("a")
    expect(performBack(shell())).toBe("close-tab-menu")
    expect(useMobileShellStore.getState().tabMenuKey).toBeNull()
  })

  it("sends one Escape for an open dialog and leaves the sheet for the next press", () => {
    useMobileShellStore.getState().openSheet("create")
    const dialog = document.createElement("div")
    dialog.setAttribute("role", "dialog")
    dialog.setAttribute("data-state", "open")
    document.body.append(dialog)
    const keys: string[] = []
    document.addEventListener("keydown", (e) => keys.push(e.key), { once: true })
    expect(performBack(shell())).toBe("dismiss-overlay")
    expect(keys).toEqual(["Escape"])
    expect(useMobileShellStore.getState().activeSheet).toBe("create")
  })

  it("ignores the shell's own sheet and panel when looking for overlays", () => {
    const sheet = document.createElement("div")
    sheet.setAttribute("role", "dialog")
    sheet.className = "amby-mobile-sheet"
    const panel = document.createElement("div")
    panel.setAttribute("role", "dialog")
    panel.setAttribute("data-mobile-panel", "left")
    document.body.append(sheet, panel)
    expect(performBack(shell())).toBe("background")
  })

  it("closes shell dialogs without sending Escape to the underlying editor", () => {
    const store = useMobileShellStore.getState()
    const screen = document.createElement("div")
    screen.setAttribute("role", "dialog")
    document.body.append(screen)
    screen.dataset.mobileTabsOverview = ""
    store.openTabsOverview()
    expect(performBack(shell())).toBe("close-sheet")
    expect(useMobileShellStore.getState().tabsOverviewOpen).toBe(false)
    delete screen.dataset.mobileTabsOverview
    screen.dataset.mobileNewTab = ""
    store.openNewTab()
    expect(performBack(shell())).toBe("close-sheet")
    expect(useMobileShellStore.getState().newTabOpen).toBe(false)
  })

  it("does not mistake a landscape viewport for an open keyboard after rotation", () => {
    const input = document.createElement("textarea")
    document.body.append(input)
    const s = shell({ panelOpen: true })
    try {
      vi.stubGlobal("innerHeight", 850)
      vi.stubGlobal("visualViewport", { height: 850 })
      performBack(s)
      vi.stubGlobal("innerHeight", 380)
      vi.stubGlobal("visualViewport", { height: 380 })
      input.focus()
      expect(performBack(s)).toBe("close-panel")
      useMobileKeyboardStore.setState({ shrunk: true })
      expect(performBack(s)).toBe("dismiss-keyboard")
    } finally {
      useMobileKeyboardStore.getState().reset()
      vi.unstubAllGlobals()
    }
  })

  it("blurs a focused editor when the keyboard is up", () => {
    const input = document.createElement("textarea")
    document.body.append(input)
    input.focus()
    Object.defineProperty(window, "innerHeight", { value: 800, configurable: true })
    Object.defineProperty(window, "visualViewport", {
      value: { height: 400 },
      configurable: true,
    })
    // Sees the tall viewport first, then the shrunk one.
    Object.defineProperty(window, "visualViewport", { value: { height: 800 }, configurable: true })
    performBack(shell())
    input.focus()
    Object.defineProperty(window, "visualViewport", { value: { height: 400 }, configurable: true })
    expect(performBack(shell())).toBe("dismiss-keyboard")
    expect(document.activeElement).not.toBe(input)
    Object.defineProperty(window, "visualViewport", { value: undefined, configurable: true })
  })
})

describe("useAndroidBack", () => {
  beforeEach(() => {
    tauri.handler = null
    tauri.onBackButtonPress.mockClear()
    tauri.unregister.mockClear()
    useMobileShellStore.getState().reset()
    window.AmbyAndroid = { moveToBackground: vi.fn() }
  })
  afterEach(() => {
    cleanup()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
    delete (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__
    delete window.AmbyAndroid
  })

  it("does not listen outside the Android shell", async () => {
    render(<Harness value={shell()} />)
    await Promise.resolve()
    expect(tauri.onBackButtonPress).not.toHaveBeenCalled()
  })

  it("listens in an Android WebView with a separately built frontend", async () => {
    vi.stubEnv("AMBY_SHELL_PLATFORM", "")
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (Linux; Android 15; wv)")
    ;(window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {}
    useMobileShellStore.getState().openSheet("menu")
    render(<Harness value={shell()} />)
    await waitFor(() => expect(tauri.handler).not.toBeNull())
    tauri.handler?.()
    expect(useMobileShellStore.getState().activeSheet).toBeNull()
    expect(window.AmbyAndroid?.moveToBackground).not.toHaveBeenCalled()
  })

  it("registers on Android, answers with the latest shell state, and unregisters on unmount", async () => {
    vi.stubEnv("AMBY_SHELL_PLATFORM", "android")
    ;(window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {}
    const first = shell()
    const { rerender, unmount } = render(<Harness value={first} />)
    await waitFor(() => expect(tauri.handler).not.toBeNull())
    const second = shell({ canGoBack: true })
    rerender(<Harness value={second} />)
    tauri.handler?.()
    expect(second.goBack).toHaveBeenCalledTimes(1)
    expect(first.goBack).not.toHaveBeenCalled()
    unmount()
    await waitFor(() => expect(tauri.unregister).toHaveBeenCalledTimes(1))
  })
})
