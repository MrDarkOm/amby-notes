import { describe, expect, it } from "vitest"
import { DEFAULT_PREFS, normalizeAppPreferences } from "../app-config"
import { SUPPORTED_LANGUAGES } from "@/locales/resources"
import { loadWhatsNewTexts } from "@/locales/whats-new"
import {
  LAST_RELEASE_WITHOUT_PAGE,
  RELEASES,
  decideWhatsNew,
  normalizeWhatsNewPrefs,
  pageReleases,
} from "./releases"

const notes = (...versions: string[]) => versions.map((version) => ({ version }) as never)
const seen = (seenVersion: string | null, previousVersion: string | null = null) => ({
  seenVersion,
  previousVersion,
})

describe("the page opens once after an update", () => {
  it("does not open in a new installation, and remembers its version", () => {
    expect(decideWhatsNew("0.1.11", DEFAULT_PREFS.whatsNew, notes("0.1.11"))).toEqual({
      open: false,
      prefs: seen("0.1.11"),
    })
  })

  it("opens after an update from a build that did not know the page", () => {
    const prefs = normalizeAppPreferences({ language: "en" }).whatsNew
    expect(prefs.seenVersion).toBe(LAST_RELEASE_WITHOUT_PAGE)
    const first = decideWhatsNew("0.1.11", prefs, notes("0.1.11", "0.1.10"))
    expect(first).toEqual({ open: true, prefs: seen("0.1.11", "0.0.0") })
    expect(decideWhatsNew("0.1.11", first.prefs!, notes("0.1.11", "0.1.10"))).toEqual({
      open: false,
      prefs: null,
    })
  })

  it("unfolds every earlier release when no build had recorded what was installed", () => {
    // Settings without the marker may come from 0.1.9 or older, not only from 0.1.10.
    const releases = ["0.1.11", "0.1.10", "0.1.9"].map((version) => ({
      version: version as never,
      date: "2026-12-31",
      features: [],
    }))
    const prefs = normalizeAppPreferences({ language: "en" }).whatsNew
    const { previousVersion } = decideWhatsNew("0.1.11", prefs, releases).prefs!
    expect(
      pageReleases("0.1.11", previousVersion, releases).older.map(({ skipped }) => skipped),
    ).toEqual([true, true])
  })

  it("counts the beta, dev and final builds of one release as one", () => {
    expect(decideWhatsNew("0.1.11-beta.1", seen("0.1.10"), notes("0.1.11")).open).toBe(true)
    for (const version of ["0.1.11-beta.2", "0.1.11-dev.4", "0.1.11"])
      expect(decideWhatsNew(version, seen("0.1.11", "0.1.10"), notes("0.1.11")).open).toBe(false)
  })

  it("waits for the notes of a build that has none yet", () => {
    expect(decideWhatsNew("0.1.11-dev.1", seen("0.1.10"), notes("0.1.10"))).toEqual({
      open: false,
      prefs: null,
    })
  })

  it("does nothing after a downgrade or with a version it cannot read", () => {
    expect(decideWhatsNew("0.1.10", seen("0.1.12"), notes("0.1.10")).open).toBe(false)
    expect(decideWhatsNew("0.1.10", seen("0.1.12"), notes("0.1.10")).prefs).toBeNull()
    expect(decideWhatsNew("unknown", seen("0.1.10"), notes("0.1.11"))).toEqual({
      open: false,
      prefs: null,
    })
  })

  it("keeps the marker of a new installation through a save, and repairs a damaged one", () => {
    expect(normalizeAppPreferences(DEFAULT_PREFS).whatsNew).toEqual(seen(null))
    expect(normalizeWhatsNewPrefs({ seenVersion: 7, previousVersion: "x" })).toEqual(seen(null))
    expect(normalizeWhatsNewPrefs({ seenVersion: "0.1.11-beta.1" }).seenVersion).toBe("0.1.11")
  })
})

describe("what the page shows", () => {
  it("tells about the installed release and marks every one that was skipped", () => {
    const { current, older } = pageReleases("0.1.10", "0.1.8")
    expect(current.version).toBe("0.1.10")
    expect(older.map(({ version, skipped }) => [version, skipped])).toEqual([
      ["0.1.9", true],
      ["0.1.8", false],
    ])
  })

  it("falls back to the newest known release, and never shows a later one than installed", () => {
    expect(pageReleases("0.1.99-dev.1", null).current).toBe(RELEASES[0])
    expect(pageReleases("0.1.9", null).current.version).toBe("0.1.9")
    expect(pageReleases("0.0.1", null).current).toBe(RELEASES[0])
  })

  it("has the same releases, lists and code marks in every language", async () => {
    const shape = (value: unknown): unknown =>
      Array.isArray(value)
        ? value.map(shape)
        : typeof value === "object" && value !== null
          ? Object.fromEntries(Object.entries(value).map(([key, child]) => [key, shape(child)]))
          : `${String(value).trim() ? "text" : "empty"}:${String(value).split("`").length}`
    const source = shape(await loadWhatsNewTexts("ru"))
    for (const { code } of SUPPORTED_LANGUAGES)
      expect(shape(await loadWhatsNewTexts(code)), code).toEqual(source)
    for (const { version } of RELEASES) expect(source).toHaveProperty([version])
  })
})
