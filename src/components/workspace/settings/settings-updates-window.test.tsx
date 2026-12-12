// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { emit } from "@tauri-apps/api/event"
import { clearMocks, mockIPC, mockWindows } from "@tauri-apps/api/mocks"
import { afterEach, expect, it } from "vitest"
import i18n from "@/lib/i18n"
import { chooseOption } from "@/lib/test-utils/amby-select"
import { DEFAULT_PREFS, SETTINGS_FILE } from "../app-config"
import { useSettingsStore } from "../use-settings-store"
import { UpdateSettings } from "./settings-updates"

afterEach(() => {
  cleanup()
  clearMocks()
  useSettingsStore.setState({ hydrated: false, prefs: DEFAULT_PREFS, devChannel: false })
})

function mockSettingsWindow(initial: Record<string, unknown>, launch = () => false) {
  let settings = JSON.stringify({ ...initial, themeLibrary: { version: 2, themes: [] } })
  mockWindows("settings")
  mockIPC(
    (command, payload) => {
      const args = payload as { rel: string; expected: string; contents: string }
      if (command === "read_app_data") return args.rel === SETTINGS_FILE ? settings : null
      if (command === "compare_write_app_data") {
        if (args.rel !== SETTINGS_FILE || args.expected !== settings) return false
        settings = args.contents
        return true
      }
      if (command === "dev_updates_launch_enabled") return launch()
    },
    { shouldMockEvents: true },
  )
  return () => JSON.parse(settings)
}

it("preserves the manual opt-in when changing settings from the Settings webview", async () => {
  await i18n.changeLanguage("en")
  const readSettings = mockSettingsWindow({ devChannel: true })
  await useSettingsStore.getState().hydrate()
  render(<UpdateSettings />)

  await chooseOption("Update channel", "Dev")
  await waitFor(() => expect(readSettings().prefs.updates.channel).toBe("dev"))
  fireEvent.click(screen.getByRole("switch"))
  await waitFor(() => expect(readSettings().prefs.updates.autoUpdate).toBe(false))
  await act(() => useSettingsStore.getState().setPrefs(DEFAULT_PREFS))
  expect(readSettings()).toMatchObject({
    devChannel: true,
    prefs: { updates: DEFAULT_PREFS.updates },
  })
})

it("refreshes the native launch flag after an event in an already-open Settings webview", async () => {
  await i18n.changeLanguage("en")
  let enabled = false
  let reads = 0
  mockSettingsWindow({}, () => {
    reads += 1
    return enabled
  })
  await useSettingsStore.getState().hydrate()
  render(<UpdateSettings />)
  fireEvent.click(screen.getByRole("combobox", { name: "Update channel" }))
  await waitFor(() => expect(reads).toBe(1))
  expect(screen.queryByRole("option", { name: "Dev" })).toBeNull()

  enabled = true
  await act(() => emit("amby:dev-updates-launch"))
  expect(await screen.findByRole("option", { name: "Dev" })).toBeTruthy()
})
