// Texts of the "What's new" page, one file per language next to this one. They are apart from the
// dictionaries of the application, because only that page needs them and it loads one language.

export type WhatsNewVersion = "0.1.10" | "0.1.9" | "0.1.8"

export interface WhatsNewGroup {
  title: string
  /** A part between backquotes is shown as code. */
  items: readonly string[]
}

interface ReleaseSummary {
  /** One or two sentences: the release in short. */
  summary: string
}

interface FullRelease extends ReleaseSummary {
  /** What a person has to know or do after the update. */
  notice: { title: string; text: string }
  plugins: { title: string; text: readonly string[] }
  themes: { title: string; text: string }
  languages: { title: string }
  groups: readonly WhatsNewGroup[]
}

export interface WhatsNewTexts {
  "0.1.10": FullRelease
  "0.1.9": ReleaseSummary
  "0.1.8": ReleaseSummary
}
