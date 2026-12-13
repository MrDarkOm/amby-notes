import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import i18n from "@/lib/i18n"
import {
  buildSettingsSearchEntries,
  matchesSettingsQuery,
  searchSettings,
  SETTINGS_SEARCH_KEYS,
} from "./settings-search-index"

const SOURCES = [
  "src/components/workspace/settings-dialog.tsx",
  ...readdirSync("src/components/workspace/settings")
    .filter((file) => file.endsWith(".tsx") && !file.includes(".test."))
    .map((file) => join("src/components/workspace/settings", file)),
]

// Rows that are not settings a person looks for: the search box itself.
const NOT_SEARCHED = new Set(["settings.search.placeholder"])

describe("settings search", () => {
  it("lists every Settings row and group title", () => {
    const listed = new Set(SETTINGS_SEARCH_KEYS.flatMap(({ keys }) => keys))
    const used = new Set<string>()
    for (const file of SOURCES) {
      const source = readFileSync(file, "utf8")
      for (const match of source.matchAll(
        /<(?:Row|SettingsGroup|SidebarSwitchRow)\b[^>]*?(?:label|title)=\{t\("([^"]+)"\)/gs,
      )) {
        used.add(match[1])
      }
    }
    const missing = [...used].filter((key) => !listed.has(key) && !NOT_SEARCHED.has(key))
    expect(missing).toEqual([])
    const unknown = [...listed].filter((key) => !i18n.exists(key))
    expect(unknown).toEqual([])
    const notText = [...listed].filter(
      (key) => typeof i18n.t(key, { returnObjects: true }) !== "string",
    )
    expect(notText).toEqual([])
  })

  it("finds Start over in About, also with a typo", async () => {
    await i18n.changeLanguage("ru")
    const entries = buildSettingsSearchEntries(i18n.t, (key) => i18n.exists(key))
    const find = (query: string) =>
      entries.filter(({ label, description }) =>
        matchesSettingsQuery(query, `${label} ${description}`),
      )
    for (const query of ["Начать заново", "Начать заного", "начать", "заметки не затрагиваются"]) {
      expect(find(query).map(({ section }) => section)).toContain("about")
    }
    expect(find("Безопасный режим").map(({ section }) => section)).toContain("plugins")
    expect(find("корзину").map(({ section }) => section)).toContain("general")
    await i18n.changeLanguage("en")
  })

  it("needs every word of the query and keeps short words exact", () => {
    expect(matchesSettingsQuery("start over", "Start over · Removes settings")).toBe(true)
    expect(matchesSettingsQuery("start ovr", "Start over")).toBe(false)
    expect(matchesSettingsQuery("stert", "Start over")).toBe(true)
    expect(matchesSettingsQuery("start theme", "Start over")).toBe(false)
    expect(matchesSettingsQuery("   ", "Start over")).toBe(false)
    expect(matchesSettingsQuery("ёлка", "Елка")).toBe(true)
  })

  it("puts label matches before hint matches", () => {
    const entries = [
      { label: "Interface font", description: "" },
      { label: "Theme", description: "Changes the interface colours" },
      { label: "Interface", description: "" },
    ]
    expect(searchSettings(entries, "interface").map(({ label }) => label)).toEqual([
      "Interface",
      "Interface font",
      "Theme",
    ])
  })
})
