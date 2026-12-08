import { afterEach, describe, expect, it, vi } from "vitest"
import i18n, { SUPPORTED_LANGUAGES, languageEnglishName, setLanguage } from "./i18n"
import * as resources from "@/locales/resources"

const { loadLocale } = resources

describe("interface language", () => {
  afterEach(async () => {
    await setLanguage("ru")
  })

  it("uses English when a lazy dictionary fails to load", async () => {
    const loader = vi
      .spyOn(resources, "loadLocale")
      .mockRejectedValueOnce(new Error("broken chunk"))
    try {
      await setLanguage("ko")
      expect(i18n.language).toBe("en")
      expect(i18n.t("common.cancel")).toBe(resources.localeResources.en.translation.common.cancel)
    } finally {
      loader.mockRestore()
    }
  })

  it("keeps the newest selection when an earlier language finishes loading", async () => {
    let finish!: (dictionary: Awaited<ReturnType<typeof loadLocale>>) => void
    const delayed = new Promise<Awaited<ReturnType<typeof loadLocale>>>((resolve) => {
      finish = resolve
    })
    const dictionary = await loadLocale("de")
    const loader = vi.spyOn(resources, "loadLocale").mockReturnValueOnce(delayed)
    try {
      const earlier = setLanguage("de")
      await setLanguage("en")
      finish(dictionary)
      await earlier
      expect(i18n.language).toBe("en")
    } finally {
      loader.mockRestore()
    }
  })

  it("uses the established default for an unrecognized language code", async () => {
    await setLanguage("en")
    await setLanguage("unknown")
    expect(i18n.language).toBe("ru")
  })

  it("loads a language that is not bundled before switching to it", async () => {
    for (const { code } of SUPPORTED_LANGUAGES) {
      await setLanguage(code)
      expect(i18n.language).toBe(code)
      const dictionary = await loadLocale(code)
      expect(i18n.t("surfaceError.retry")).toBe(dictionary.surfaceError.retry)
    }
  })

  it("tells the page its language, so fonts, hyphenation and screen readers follow it", async () => {
    const root = { lang: "en" }
    vi.stubGlobal("document", { documentElement: root })
    try {
      await setLanguage("zh-CN")
      expect(root.lang).toBe("zh-CN")
      await setLanguage("ru")
      expect(root.lang).toBe("ru")
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it("names every language in its own words and in English", () => {
    const names = SUPPORTED_LANGUAGES.map((language) => language.nativeName)
    expect(new Set(names).size).toBe(names.length)
    expect(languageEnglishName("ja")).toBe("Japanese")
    expect(languageEnglishName("zh-CN")).toBe("Simplified Chinese")
    expect(languageEnglishName("pt-BR")).toBe("Brazilian Portuguese")
    expect(languageEnglishName("ko")).toBe("Korean")
    expect(languageEnglishName("xx")).toBe("English")
  })

  it("uses the plural forms of the language", async () => {
    // Japanese and Korean have one form: the bare key, whatever the count.
    for (const code of ["ja", "ko"] as const) {
      await setLanguage(code)
      const one = i18n.t("backups.files", { count: 1 })
      const many = i18n.t("backups.files", { count: 5 })
      expect(one, code).toContain("1")
      expect(many, code).toContain("5")
      expect(one.replace("1", ""), code).toBe(many.replace("5", ""))
    }
    await setLanguage("de")
    expect(i18n.t("backups.files", { count: 1 })).not.toBe(
      i18n.t("backups.files", { count: 5 }).replace("5", "1"),
    )
  })

  it("never falls back to Russian for a million of something", async () => {
    // Spanish, French, Italian and Portuguese have a "many" form for millions.
    for (const code of ["es", "fr", "it", "pt-BR"] as const) {
      await setLanguage(code)
      const text = i18n.t("backups.files", { count: 1_000_000 })
      expect(text, code).toBe(
        (await loadLocale(code)).backups.files_other!.replace("{{count}}", "1000000"),
      )
    }
  })

  it("formats dates and numbers in the interface language", async () => {
    await setLanguage("de")
    expect(new Intl.NumberFormat(i18n.language).format(1.5)).toBe("1,5")
    await setLanguage("zh-CN")
    expect(
      new Intl.DateTimeFormat(i18n.language, { month: "long" }).format(new Date(2026, 0, 5)),
    ).toBe("一月")
  })

  it("keeps intentionally empty translations empty and interpolates context values", async () => {
    await setLanguage("en")
    expect(i18n.t("help.guide.tips.content.description")).toBe("")
    expect(i18n.t("actions.helpWithContext", { context: "Editor" })).toBe("Help (Editor)")
  })
})
