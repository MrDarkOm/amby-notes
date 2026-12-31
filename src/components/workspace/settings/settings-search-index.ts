import type { TFunction } from "i18next"
import { isMobileShell } from "@/lib/platform"
import { isTauri } from "@/lib/storage"
import { isModuleSupported } from "@/lib/modules/catalog"
import type { SettingsSectionId } from "../settings-navigation"
import type { SearchResultItem } from "./settings-search"

/**
 * Every setting Settings shows, by section: group titles and row labels as locale keys. Search
 * looks through each label together with its hint (`<key>Hint`, or `<parent>.hint` for a
 * `<parent>.label` key), so a setting is found by any word a person reads next to it.
 *
 * When a row is added to a section, add its label key here; settings-search-index.test.ts checks
 * that every `<Row label>` and `<SettingsGroup title>` in the Settings sources is listed.
 */
export const SETTINGS_SEARCH_KEYS: ReadonlyArray<{
  section: SettingsSectionId
  keys: readonly string[]
  targetId?: string
}> = [
  {
    section: "general",
    keys: [
      "settings.appearance.language",
      "settings.groups.workspace",
      "settings.general.deleteMode",
      "settings.general.folderClickToggles",
      "settings.general.confirmFileDelete",
      "settings.groups.startup",
      "settings.startup.reopenLastVault",
      "settings.startup.restoreSession",
      "settings.groups.commandLine",
      "settings.cliPath.label",
      "settings.groups.data",
      "settings.data.location",
      "settings.data.recent",
      "settings.data.reset",
    ],
  },
  {
    section: "appearance",
    keys: [
      "settings.appearance.themeLibrary",
      "settings.appearance.appIcon",
      "settings.appearance.theme",
      "settings.appearance.themeMode",
      "settings.appearance.themeEditor.rowLabel",
      "settings.groups.glass",
      "settings.appearance.glassEffects",
      "settings.appearance.glassStyle",
      "settings.groups.colorsEffects",
      "settings.appearance.accent",
      "settings.appearance.rainbowTree",
      "settings.appearance.treeGuides",
      "settings.groups.typography",
      "settings.appearance.fontFamily",
      "settings.appearance.fontScale",
    ],
  },
  {
    section: "interface",
    keys: [
      "settings.groups.interface",
      "settings.appearance.density",
      "settings.interface.rightPanel",
      "settings.interface.pinWorkspace",
      "settings.interface.bottomBar",
      "settings.interface.noteWidth",
      "settings.interface.databaseWidth",
      "settings.interface.tooltipDelay",
    ],
  },
  {
    section: "editor",
    keys: [
      "settings.groups.editing",
      "settings.editor.defaultViewMode",
      "settings.editor.autosave",
      "settings.editor.notePages",
    ],
  },
  {
    section: "modules",
    targetId: "history",
    keys: [
      "settings.history.enabled",
      "settings.history.autoPrune",
      "settings.history.maxAgeDays",
      "settings.history.maxCopies",
      "settings.history.clear",
    ],
  },
  {
    section: "modules",
    targetId: "favorites",
    keys: ["favoritesPlacement.inTree", "favoritesPlacement.panel"],
  },
  {
    section: "modules",
    targetId: "browser",
    keys: [
      "webTab.settings.searchEngine",
      "webTab.settings.siteData",
      "webTab.settings.cache",
      "webTab.settings.recordHistory",
      "webTab.settings.history",
    ],
  },
  {
    section: "plugins",
    keys: [
      "settings.plugins.safeMode",
      "settings.plugins.autoUpdate",
      "settings.plugins.developerMode",
    ],
  },
  {
    section: "sync",
    keys: [
      "sync.title",
      "sync.wizard.server.address",
      "sync.wizard.choice.create",
      "sync.recovery.title",
      "sync.connected.devices",
      "backups.title",
    ],
  },
  {
    section: "about",
    keys: [
      "settings.about.app",
      "settings.about.startOver.label",
      "settings.groups.updates",
      "settings.updates.autoUpdate",
      "settings.updates.check",
      "settings.updates.channel",
      "settings.updates.currentVersion",
      "whatsNew.settingsLabel",
      "settings.updates.license",
      "settings.updates.licenses",
      "settings.debug.groupTitle",
      "settings.debug.enabled",
      "settings.debug.logLevel",
      "settings.debug.logToFile",
      "settings.debug.viewLogs",
      "settings.debug.systemContextMenu",
      "settings.debug.devtoolsTitle",
      "settings.debug.designReference",
    ],
  },
]

type Translate = (key: string, options?: { returnObjects: true }) => unknown

function texts(value: unknown): string[] {
  if (typeof value === "string") return [value]
  if (value && typeof value === "object") return Object.values(value).flatMap(texts)
  return []
}

/**
 * The hint shown under a label, or "" when the label has none. A hint that changes with the
 * setting's value is a group of texts: all of them are searched.
 */
function settingHint(key: string, t: Translate, exists: (key: string) => boolean) {
  const candidates = [`${key}Hint`]
  if (key.endsWith(".label")) candidates.push(`${key.slice(0, -".label".length)}.hint`)
  const hintKey = candidates.find(exists)
  return hintKey ? texts(t(hintKey, { returnObjects: true })).join(" · ") : ""
}

export function buildSettingsSearchEntries(
  t: TFunction | Translate,
  exists: (key: string) => boolean,
): SearchResultItem[] {
  const nativeDesktop = isTauri() && !isMobileShell()
  // Where there is no built-in browser there are no settings of it to find.
  const shown = SETTINGS_SEARCH_KEYS.filter(
    ({ targetId }) => targetId !== "browser" || isModuleSupported("browser"),
  )
  return shown.flatMap(({ section, keys, targetId }) =>
    keys
      .filter((key) => nativeDesktop || key !== "settings.debug.devtoolsTitle")
      .map((key) => ({
        section,
        label: texts((t as Translate)(key)).join(" "),
        description: settingHint(key, t as Translate, exists),
        ...(targetId ? { targetId } : {}),
      })),
  )
}

const WORD = /[\p{L}\p{N}]+/gu

function words(text: string) {
  return text.toLocaleLowerCase().replace(/ё/g, "е").match(WORD) ?? []
}

/** True when `a` and `b` differ by at most one inserted, removed or replaced letter. */
function withinOneEdit(a: string, b: string) {
  if (Math.abs(a.length - b.length) > 1) return false
  let i = 0
  let j = 0
  let edits = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i++
      j++
      continue
    }
    if (++edits > 1) return false
    if (a.length > b.length) i++
    else if (b.length > a.length) j++
    else {
      i++
      j++
    }
  }
  return edits + (a.length - i) + (b.length - j) <= 1
}

/**
 * Matches when every word of the query is found in the text: as the start of a word, inside a
 * word, or — for words of five letters or more — with one letter typed wrong ("заного" finds
 * "заново").
 */
export function matchesSettingsQuery(query: string, text: string) {
  const wanted = words(query)
  if (wanted.length === 0) return false
  const have = words(text)
  return wanted.every((word) =>
    have.some(
      (candidate) =>
        candidate.includes(word) ||
        (word.length >= 5 &&
          (withinOneEdit(word, candidate) || withinOneEdit(word, candidate.slice(0, word.length)))),
    ),
  )
}

/**
 * The entries that match the query, best first: a label that is the query, then labels that
 * match, then entries found only through their hint. Ties keep the order Settings shows them in.
 */
export function searchSettings<T extends { label: string; description: string }>(
  entries: readonly T[],
  query: string,
): T[] {
  const exact = query.trim().toLocaleLowerCase()
  const rank = (entry: T) => {
    if (entry.label.toLocaleLowerCase() === exact) return 0
    if (matchesSettingsQuery(query, entry.label)) return 1
    return matchesSettingsQuery(query, `${entry.label} ${entry.description}`) ? 2 : 3
  }
  return entries
    .map((entry, index) => ({ entry, index, rank: rank(entry) }))
    .filter(({ rank }) => rank < 3)
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map(({ entry }) => entry)
}
