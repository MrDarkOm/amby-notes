import * as semver from "semver"
import type { WhatsNewVersion } from "@/locales/whats-new/types"

export type FeatureArt = "plugins" | "themes" | "languages"

export interface ReleaseEntry {
  version: WhatsNewVersion
  /** The day of the release, `YYYY-MM-DD`. */
  date: string
  /** Where the button of the notice leads. The words of the notice are in the texts. */
  noticeAction?: "plugins"
  /** The big changes in their order. A release without them is only listed under the previous ones. */
  features: readonly FeatureArt[]
}

/**
 * The releases the page tells about, newest first. The texts are in `src/locales/whats-new/`, in
 * every language. A new release gets its entry when its notes are curated (docs/ai/agent-guidelines.md).
 */
export const RELEASES: readonly ReleaseEntry[] = [
  {
    version: "0.1.10",
    date: "2026-12-13",
    noticeAction: "plugins",
    features: ["plugins", "themes", "languages"],
  },
  { version: "0.1.9", date: "2026-11-27", features: [] },
  { version: "0.1.8", date: "2026-10-16", features: [] },
]

/** `0.1.11-beta.2` → `0.1.11`: the builds of one release share its page. */
function releaseBase(version: string): string | null {
  const parsed = semver.parse(version)
  return parsed ? `${parsed.major}.${parsed.minor}.${parsed.patch}` : null
}

export interface WhatsNewPrefs {
  /** The release whose page was shown or was not needed. `null`: a new installation. */
  seenVersion: string | null
  /** What was installed before that, so the page can unfold every release that was skipped. */
  previousVersion: string | null
}

/** The last release without this page: what settings saved without the field were written by, at most. */
export const LAST_RELEASE_WITHOUT_PAGE = "0.1.10"

/** Older than every release: what was installed is not known, so none was shown. */
const NOTHING_SHOWN = "0.0.0"

export function normalizeWhatsNewPrefs(raw: unknown): WhatsNewPrefs {
  if (typeof raw !== "object" || raw === null)
    return { seenVersion: LAST_RELEASE_WITHOUT_PAGE, previousVersion: null }
  const { seenVersion, previousVersion } = raw as Partial<Record<keyof WhatsNewPrefs, unknown>>
  const version = (value: unknown) => (typeof value === "string" ? releaseBase(value) : null)
  return { seenVersion: version(seenVersion), previousVersion: version(previousVersion) }
}

export interface WhatsNewDecision {
  open: boolean
  /** What to remember; `null` when nothing changes. */
  prefs: WhatsNewPrefs | null
}

/** Whether this start is the first one after an update that has something to tell. */
export function decideWhatsNew(
  installed: string,
  prefs: WhatsNewPrefs,
  releases: readonly Pick<ReleaseEntry, "version">[] = RELEASES,
): WhatsNewDecision {
  const base = releaseBase(installed)
  if (!base) return { open: false, prefs: null }
  const { seenVersion } = prefs
  if (!seenVersion)
    return { open: false, prefs: { seenVersion: base, previousVersion: prefs.previousVersion } }
  if (!semver.gt(base, seenVersion)) return { open: false, prefs: null }
  // A build whose notes are not written yet stays "not seen", so the page opens once they are.
  const news = releases.some(
    ({ version }) => semver.gt(version, seenVersion) && semver.lte(version, base),
  )
  return news
    ? {
        open: true,
        prefs: {
          seenVersion: base,
          // Settings without the marker are read as the last release without the page, but any
          // older build may have written them.
          previousVersion: seenVersion === LAST_RELEASE_WITHOUT_PAGE ? NOTHING_SHOWN : seenVersion,
        },
      }
    : { open: false, prefs: null }
}

/** The release the page is about, and the older ones; `skipped` were never shown to this person. */
export function pageReleases(
  installed: string,
  previousVersion: string | null,
  releases: readonly ReleaseEntry[] = RELEASES,
): { current: ReleaseEntry; older: (ReleaseEntry & { skipped: boolean })[] } {
  const base = releaseBase(installed)
  const known = base ? releases.filter(({ version }) => semver.lte(version, base)) : releases
  const [current, ...older] = known.length > 0 ? known : releases
  return {
    current,
    older: older.map((release) => ({
      ...release,
      skipped: previousVersion !== null && semver.gt(release.version, previousVersion),
    })),
  }
}
