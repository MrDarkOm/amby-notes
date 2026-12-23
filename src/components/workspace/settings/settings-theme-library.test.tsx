// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ThemeProvider } from "@/components/theme-provider"
import i18n from "@/lib/i18n"
import * as storage from "@/lib/storage"
import gruvboxV1 from "@/themes/fixtures/v1/gruvbox.json"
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

describe("portable theme import and export", () => {
  it.each([1, 2])("imports a version %s file and exports format 2", async (version) => {
    const core =
      version === 1
        ? { "--background": "150 20% 8%", "--unknown": "black" }
        : { "--color-surface": "hsl(150 20% 8%)", "--unknown": "black" }
    const plugins =
      version === 2
        ? {
            "amby.creative": { "--color-plugin-amby-creative-card-bg": "#123456" },
          }
        : undefined
    vi.spyOn(storage, "importTextFile").mockResolvedValue(
      "\uFEFF" +
        JSON.stringify({
          format: "amby-theme",
          version,
          id: "forest",
          name: "Forest",
          mode: "dark",
          tokens: core,
          plugins,
        }),
    )
    const exportFile = vi.spyOn(storage, "exportTextFile").mockResolvedValue(null)
    await useSettingsStore.getState().hydrate()
    render(<Picker />)

    fireEvent.click(screen.getByRole("button", { name: "Import theme" }))
    const notice = await screen.findByTestId("notice-line")
    expect(notice.textContent).toContain("--unknown")
    expect(screen.getAllByTestId("notice-line")).toHaveLength(1)
    fireEvent.click(await screen.findByRole("button", { name: "Export" }))

    await waitFor(() => expect(exportFile).toHaveBeenCalledOnce())
    const [[text, filename]] = exportFile.mock.calls
    expect(filename).toBe("forest.amby-theme.json")
    const expected = {
      format: "amby-theme",
      version: 2,
      id: "forest",
      name: "Forest",
      mode: "dark",
      tokens: { "--color-surface": "hsl(150 20% 8%)" },
      ...(plugins && { plugins }),
    }
    expect(JSON.parse(text)).toEqual(expected)
    expect((await loadSettings()).themeLibrary?.themes).toEqual([expected])
  })
  it("imports a v1 palette silently when its overrides follow the migration map", async () => {
    vi.spyOn(storage, "importTextFile").mockResolvedValue(JSON.stringify(gruvboxV1))
    await useSettingsStore.getState().hydrate()
    render(<Picker />)

    fireEvent.click(screen.getByRole("button", { name: "Import theme" }))
    await screen.findByRole("button", { name: "Export" })
    expect(screen.queryByTestId("notice-line")).toBeNull()
  })

  it("keeps the previous selection and library when saving an import fails", async () => {
    await useSettingsStore.getState().hydrate()
    const previous = useSettingsStore.getState().prefs.theme
    vi.spyOn(storage, "importTextFile").mockResolvedValue(
      JSON.stringify({
        format: "amby-theme",
        version: 2,
        id: "forest",
        name: "Forest",
        mode: "dark",
        tokens: { "--color-surface": "#102018" },
      }),
    )
    vi.spyOn(storage.settingsRepository, "compareWriteGlobalRaw").mockRejectedValueOnce(
      new Error("writeFailed"),
    )
    render(<Picker />)

    fireEvent.click(screen.getByRole("button", { name: "Import theme" }))
    await waitFor(() => expect(useSettingsStore.getState().lastSaveError).toBeTruthy())
    expect(useSettingsStore.getState().prefs.theme).toBe(previous)
    expect(useSettingsStore.getState().themes).toEqual([])
    expect((await loadSettings()).themeLibrary?.themes).toEqual([])
  })
})
