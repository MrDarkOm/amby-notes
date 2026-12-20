// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest"
import { useSettingsStore } from "@/components/workspace/use-settings-store"
import { DEFAULT_PREFS } from "@/components/workspace/app-config"
import {
  handleContextMenu,
  installContextMenuGuard,
} from "@/components/workspace/context-menu-guard"

function fire(handled = false): MouseEvent {
  const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true })
  if (handled) event.preventDefault()
  return event
}

describe("handleContextMenu", () => {
  it("prevents the system menu when the switch is off", () => {
    const e = fire()
    handleContextMenu(e, false)
    expect(e.defaultPrevented).toBe(true)
  })
  it("lets the system menu show when on and nothing handled it", () => {
    const e = fire()
    handleContextMenu(e, true)
    expect(e.defaultPrevented).toBe(false)
  })
  it("keeps an event handled by an Amby menu prevented when on", () => {
    const e = fire(true)
    handleContextMenu(e, true)
    expect(e.defaultPrevented).toBe(true)
  })
})

describe("installContextMenuGuard", () => {
  let dispose: () => void = () => {}
  afterEach(() => {
    dispose()
    useSettingsStore.setState({ prefs: DEFAULT_PREFS })
  })

  it("follows the preference live without reinstalling", () => {
    dispose = installContextMenuGuard()
    const off = fire()
    window.dispatchEvent(off)
    expect(off.defaultPrevented).toBe(true)
    useSettingsStore.setState({ prefs: { ...DEFAULT_PREFS, systemContextMenu: true } })
    const on = fire()
    window.dispatchEvent(on)
    expect(on.defaultPrevented).toBe(false)
  })
})
