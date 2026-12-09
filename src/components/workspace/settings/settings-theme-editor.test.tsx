// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import i18n from "@/lib/i18n"
import { confirm } from "@/lib/confirm"
import { moduleHost } from "@/lib/modules"
import { BUILTIN_THEMES, themeById, type ThemeDefinition } from "@/lib/themes"
import { loadSettings } from "../app-config"
import { useSettingsStore } from "../use-settings-store"
import { ThemeLibrary } from "./settings-theme-library"

vi.mock("@/lib/confirm", () => ({ confirm: vi.fn() }))

const forest = {
  format: "amby-theme",
  version: 2,
  id: "forest",
  name: "Forest",
  mode: "dark",
  tokens: { "--color-accent": "#112233", "--color-menu-fg": "#ddeecc", "--radius-md": "6px" },
  plugins: { "gone.plugin": { "--color-plugin-gone-plugin-x": "#222222" } },
} as ThemeDefinition

const SETTINGS_KEY = "amby:g:settings.json"
const root = document.documentElement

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

async function open(selected: string, themes: ThemeDefinition[] = [forest]) {
  await useSettingsStore.getState().hydrate()
  await useSettingsStore.getState().setThemes(themes)
  await useSettingsStore.getState().setPrefs({ theme: selected })
  render(<Picker />)
}

const field = (name: string) => screen.getByRole("textbox", { name: `Value of ${name}` })
const dialog = () => screen.getByRole("dialog", { name: "Edit theme" })

beforeEach(async () => {
  await i18n.changeLanguage("en")
  useSettingsStore.setState({ hydrated: false })
  vi.mocked(confirm).mockReset()
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  localStorage.clear()
  root.removeAttribute("style")
})

describe("theme editor: live preview", () => {
  it("applies a valid change at once and restores the previous theme on cancel", async () => {
    root.style.setProperty("--color-accent", "#111111")
    await open("forest")
    const before = localStorage.getItem(SETTINGS_KEY)
    fireEvent.click(screen.getByRole("button", { name: "Edit" }))
    within(dialog())
    fireEvent.change(field("Accent"), { target: { value: "#abcdef" } })
    expect(root.style.getPropertyValue("--color-accent")).toBe("#abcdef")

    vi.mocked(confirm).mockResolvedValue(true)
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Edit theme" })).toBeNull())
    expect(root.style.getPropertyValue("--color-accent")).toBe("#111111")
    expect(localStorage.getItem(SETTINGS_KEY)).toBe(before)
  })

  it("shows an invalid value inline and never applies it", async () => {
    await open("forest")
    fireEvent.click(screen.getByRole("button", { name: "Edit" }))
    fireEvent.change(field("Accent"), { target: { value: "#abcdef" } })
    fireEvent.change(field("Accent"), { target: { value: "nonsense" } })
    expect(root.style.getPropertyValue("--color-accent")).toBe("#abcdef")
    expect(field("Accent").getAttribute("aria-invalid")).toBe("true")
    expect(screen.getByText(/not a valid value/i)).toBeTruthy()
  })

  it("filters the settings with the search box", async () => {
    await open("forest")
    fireEvent.click(screen.getByRole("button", { name: "Edit" }))
    expect(field("Raised surface")).toBeTruthy()
    fireEvent.change(screen.getByRole("searchbox", { name: "Search settings" }), {
      target: { value: "sunken surface" },
    })
    expect(screen.queryByRole("textbox", { name: "Value of Raised surface" })).toBeNull()
    expect(field("Sunken surface")).toBeTruthy()
  })

  it("lists the categories generated from the registry", async () => {
    await open("forest")
    fireEvent.click(screen.getByRole("button", { name: "Edit" }))
    for (const name of ["Colors", "Type", "Shape", "Elevation", "Plugins"])
      expect(within(dialog()).getByRole("button", { name })).toBeTruthy()
    fireEvent.click(within(dialog()).getByRole("button", { name: "Shape" }))
    expect(field("Medium corner radius").getAttribute("value")).toBe("6px")
  })
})

describe("theme editor: saving", () => {
  it("writes into the library, keeps the plugins section and leaves the old key alone", async () => {
    await open("forest")
    const rawBefore = JSON.parse(localStorage.getItem(SETTINGS_KEY)!)
    fireEvent.click(screen.getByRole("button", { name: "Edit" }))
    expect(screen.queryByRole("textbox", { name: "Value of Menu: text" })).toBeNull()
    fireEvent.change(field("Accent"), { target: { value: "#abcdef" } })
    fireEvent.click(screen.getByRole("button", { name: "Save theme" }))

    await waitFor(async () =>
      expect((await loadSettings()).themeLibrary?.themes[0].tokens["--color-accent"]).toBe(
        "#abcdef",
      ),
    )
    const saved = (await loadSettings()).themeLibrary!.themes
    expect(saved).toHaveLength(1)
    expect(saved[0].plugins).toEqual(forest.plugins)
    expect(saved[0].tokens["--color-menu-fg"]).toBe("#ddeecc")
    expect(saved[0].tokens["--radius-md"]).toBe("6px")
    const rawAfter = JSON.parse(localStorage.getItem(SETTINGS_KEY)!)
    expect(rawAfter.themes).toEqual(rawBefore.themes)
    expect(screen.queryByRole("dialog", { name: "Edit theme" })).toBeNull()
  })

  it("edits tokens declared by an installed plugin and keeps overrides of absent plugins", async () => {
    vi.spyOn(moduleHost, "getActivePluginTokens").mockReturnValue(
      new Map([
        [
          "amby.creative",
          {
            "--color-plugin-amby-creative-card-bg": {
              kind: "color",
              light: "#ffffff",
              dark: "#000000",
              description: "Card background",
            },
          },
        ],
      ]),
    )
    await open("forest")
    fireEvent.click(screen.getByRole("button", { name: "Edit" }))
    fireEvent.click(within(dialog()).getByRole("button", { name: "Plugins" }))
    expect(screen.getByText("gone.plugin")).toBeTruthy()
    expect(screen.getByText("Not installed")).toBeTruthy()
    expect(field("--color-plugin-gone-plugin-x").hasAttribute("readonly")).toBe(true)
    fireEvent.change(field("Card background"), { target: { value: "#444444" } })
    expect(root.style.getPropertyValue("--color-plugin-amby-creative-card-bg")).toBe("#444444")
    fireEvent.click(screen.getByRole("button", { name: "Save theme" }))

    await waitFor(async () =>
      expect((await loadSettings()).themeLibrary?.themes[0].plugins).toEqual({
        ...forest.plugins,
        "amby.creative": { "--color-plugin-amby-creative-card-bg": "#444444" },
      }),
    )
  })

  it("duplicates a built-in theme and never modifies the built-in", async () => {
    const builtinBefore = JSON.stringify(BUILTIN_THEMES)
    await open("catppuccin")
    fireEvent.click(screen.getByRole("button", { name: "Duplicate and edit" }))
    expect((screen.getByRole("textbox", { name: "Theme name" }) as HTMLInputElement).value).toBe(
      "Catppuccin copy",
    )
    fireEvent.change(field("Accent"), { target: { value: "#abcdef" } })
    fireEvent.click(screen.getByRole("button", { name: "Save theme" }))

    await waitFor(async () => expect((await loadSettings()).themeLibrary?.themes).toHaveLength(2))
    const copy = (await loadSettings()).themeLibrary!.themes.find(
      (theme) => theme.id === "catppuccin-copy",
    )!
    expect(copy.tokens["--color-accent"]).toBe("#abcdef")
    expect(copy.tokens["--color-surface"]).toBe(
      themeById("catppuccin", []).tokens["--color-surface"],
    )
    expect(JSON.stringify(BUILTIN_THEMES)).toBe(builtinBefore)
    await waitFor(() => expect(useSettingsStore.getState().prefs.theme).toBe("catppuccin-copy"))
  })

  it("requires a unique name among user themes", async () => {
    await open("forest")
    fireEvent.click(screen.getByRole("button", { name: "New theme" }))
    const name = screen.getByRole("textbox", { name: "Theme name" })
    fireEvent.change(name, { target: { value: "Forest" } })
    expect(screen.getByText("Another theme already has this name.")).toBeTruthy()
    expect((screen.getByRole("button", { name: "Save theme" }) as HTMLButtonElement).disabled).toBe(
      true,
    )
    fireEvent.change(name, { target: { value: " " } })
    expect(screen.getByText("Enter a name for the theme.")).toBeTruthy()
    fireEvent.change(name, { target: { value: "Dune" } })
    expect((screen.getByRole("button", { name: "Save theme" }) as HTMLButtonElement).disabled).toBe(
      false,
    )
  })
})

describe("theme editor: unsaved changes", () => {
  it("asks once before discarding and stays open on no", async () => {
    await open("forest")
    fireEvent.click(screen.getByRole("button", { name: "Edit" }))
    fireEvent.change(field("Accent"), { target: { value: "#abcdef" } })
    vi.mocked(confirm).mockResolvedValue(false)
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1))
    expect(vi.mocked(confirm).mock.calls[0][0].destructive).toBe(true)
    expect(dialog()).toBeTruthy()
    expect(root.style.getPropertyValue("--color-accent")).toBe("#abcdef")
  })

  it("closes without a question when nothing changed", async () => {
    await open("forest")
    fireEvent.click(screen.getByRole("button", { name: "Edit" }))
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Edit theme" })).toBeNull())
    expect(confirm).not.toHaveBeenCalled()
  })
})
