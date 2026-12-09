// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ThemeProvider } from "@/components/theme-provider"
import i18n from "@/lib/i18n"
import { themeById } from "@/lib/themes"
import { DEFAULT_PREFS, loadSettings, saveSettingsPatch } from "../app-config"
import { useApplyPreferences, useSettingsStore } from "../use-settings-store"
import { ThemeLibrary } from "./settings-theme-library"

beforeEach(async () => {
  await i18n.changeLanguage("en")
  useSettingsStore.setState({ hydrated: false })
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  localStorage.clear()
  document.documentElement.removeAttribute("class")
  document.documentElement.removeAttribute("style")
  delete document.documentElement.dataset.ambyTheme
})

function Picker() {
  const { prefs, themes, setPrefs, setThemes } = useSettingsStore()
  return (
    <ThemeLibrary
      selectedThemeId={prefs.theme}
      themes={themes}
      onSelect={(theme) => void setPrefs({ theme })}
      onThemesChange={setThemes}
    />
  )
}

function ApplyPreferences() {
  useApplyPreferences()
  return null
}

describe("built-in theme system modes", () => {
  it.each([
    ["dark", "system"],
    ["catppuccin", "catppuccin:system"],
    ["gruvbox", "gruvbox:system"],
  ])("offers all modes for %s and saves the system ID", async (theme, systemId) => {
    useSettingsStore.setState({ hydrated: true, prefs: { ...DEFAULT_PREFS, theme }, themes: [] })
    render(<Picker />)

    fireEvent.keyDown(screen.getAllByRole("combobox")[1], { key: "Enter" })
    const options = await screen.findAllByRole("option")
    expect(options.map((option) => option.textContent)).toEqual(["Light", "Dark", "System"])
    fireEvent.click(screen.getByRole("option", { name: "System" }))

    await waitFor(async () => expect((await loadSettings()).prefs.theme).toBe(systemId))
  })

  it.each([
    ["system", "light", "dark"],
    ["catppuccin:system", "catppuccin-light", "catppuccin"],
    ["gruvbox:system", "gruvbox-light", "gruvbox"],
  ])("switches the applied palette live for %s", async (theme, lightId, darkId) => {
    const listeners = new Set<(event: { matches: boolean }) => void>()
    const mediaQuery = {
      matches: false,
      addListener: (listener: (event: { matches: boolean }) => void) => listeners.add(listener),
      removeListener: (listener: (event: { matches: boolean }) => void) =>
        listeners.delete(listener),
    }
    const matchMedia = vi.spyOn(window, "matchMedia").mockImplementation(() => {
      return mediaQuery as unknown as MediaQueryList
    })
    await saveSettingsPatch({ prefs: { ...DEFAULT_PREFS, theme } })
    render(
      <ThemeProvider attribute="class" defaultTheme="dark" enableSystem>
        <ApplyPreferences />
      </ThemeProvider>,
    )

    const root = document.documentElement
    const background = (id: string) =>
      (themeById(id, []).tokens as Record<string, string | undefined>)["--color-surface"] ?? ""
    await waitFor(() => {
      expect(root.dataset.ambyTheme).toBe(theme)
      expect(root.classList.contains("light")).toBe(true)
      expect(root.style.getPropertyValue("--color-surface")).toBe(background(lightId))
    })

    expect(matchMedia).toHaveBeenCalledWith("(prefers-color-scheme: dark)")
    expect(listeners.size).toBe(1)
    const changeAppearance = (matches: boolean) =>
      act(() => {
        mediaQuery.matches = matches
        for (const listener of listeners) listener({ matches })
      })

    changeAppearance(true)
    expect(root.classList.contains("dark")).toBe(true)
    expect(root.style.getPropertyValue("--color-surface")).toBe(background(darkId))

    changeAppearance(false)
    expect(root.classList.contains("light")).toBe(true)
    expect(root.style.getPropertyValue("--color-surface")).toBe(background(lightId))
    expect((await loadSettings()).prefs.theme).toBe(theme)
  })
})
