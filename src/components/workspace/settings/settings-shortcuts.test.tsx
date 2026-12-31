// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import i18n from "@/lib/i18n"
import { moduleHost } from "@/lib/modules/host/module-host"
import { DEFAULT_PREFS } from "../app-config"
import { useSettingsStore } from "../use-settings-store"
import { ShortcutsTab } from "./settings-shortcuts"

const setPrefs = vi.fn(async (patch: object) => {
  useSettingsStore.setState((state) => ({ prefs: { ...state.prefs, ...patch } }))
})

beforeEach(() => {
  useSettingsStore.setState({ prefs: DEFAULT_PREFS, setPrefs })
  moduleHost.pluginCommands.register(
    { id: "record", title: "Record", defaultShortcut: "Mod+Shift+D", run: vi.fn() },
    "me.voice",
  )
})

afterEach(() => {
  cleanup()
  moduleHost.pluginCommands.unregisterAllForModule("me.voice")
  setPrefs.mockClear()
})

const button = (name: RegExp) => screen.getByRole("button", { name })

it("changes and restores the shortcut of a plugin command", () => {
  render(<ShortcutsTab />)
  fireEvent.click(button(/me\.voice: Record/))
  fireEvent.keyDown(button(/me\.voice: Record/), { key: "F6", code: "F6" })
  expect(useSettingsStore.getState().prefs.pluginShortcuts).toEqual({ "me.voice:record": "F6" })
  const resets = screen.getAllByRole("button", { name: i18n.t("settings.shortcuts.resetOne") })
  fireEvent.click(resets[resets.length - 1])
  expect(useSettingsStore.getState().prefs.pluginShortcuts).toEqual({})
})

it("does not let the app and a plugin share keys", () => {
  render(<ShortcutsTab />)
  const app = button(new RegExp(i18n.t("settings.shortcuts.search")))
  fireEvent.click(app)
  fireEvent.keyDown(app, { key: "D", code: "KeyD", ctrlKey: true, shiftKey: true })
  // In the row the keys were for: the list is long, and its head may be out of sight.
  const alert = screen.getByRole("alert")
  expect(alert.textContent).toContain("me.voice: Record")
  expect(alert.parentElement!.parentElement!.contains(app)).toBe(true)
  expect(useSettingsStore.getState().prefs.shortcuts.search).toBe(DEFAULT_PREFS.shortcuts.search)
})
