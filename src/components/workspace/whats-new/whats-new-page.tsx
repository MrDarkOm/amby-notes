import * as React from "react"
import { BookOpen, ChevronRight, ExternalLink, FileArchive, GitBranch, Info } from "lucide-react"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/primitives"
import { CHANGELOG_URL } from "@/lib/app-release-page"
import { getCurrentAppVersion } from "@/lib/app-updater"
import { SUPPORTED_LANGUAGES } from "@/locales/resources"
import { loadWhatsNewTexts } from "@/locales/whats-new"
import type { WhatsNewTexts } from "@/locales/whats-new/types"
import { BUILTIN_THEMES } from "@/themes"
import { STANDARD_THEME_PREVIEW } from "@/themes/palettes"
import { LazyEditorFallback } from "../orchestration/lazy-surfaces"
import { OPEN_SETTINGS_REQUEST_EVENT } from "../settings-navigation"
import { openWebAddressInBrowser } from "../tiptap/external-open"
import { useSettingsStore } from "../use-settings-store"
import { pageReleases, type FeatureArt } from "./releases"

type FullTexts = WhatsNewTexts["0.1.10"]

function openPluginSettings() {
  window.dispatchEvent(
    new CustomEvent(OPEN_SETTINGS_REQUEST_EVENT, { detail: { section: "plugins" } }),
  )
}

/** Text whose parts between backquotes are code. */
function RichText({ text }: { text: string }) {
  return text
    .split("`")
    .map((part, index) =>
      index % 2 === 1 ? (
        <code key={index}>{part}</code>
      ) : (
        <React.Fragment key={index}>{part}</React.Fragment>
      ),
    )
}

function PluginsFeature({ texts }: { texts: FullTexts }) {
  const { t } = useTranslation()
  const rows = [
    {
      Icon: BookOpen,
      name: t("settings.modules.creative"),
      hint: t("whatsNew.workshopHint"),
      official: true,
    },
    { Icon: GitBranch, name: t("whatsNew.github"), hint: t("whatsNew.githubHint") },
    { Icon: FileArchive, name: t("whatsNew.zip"), hint: t("whatsNew.zipHint") },
  ]
  return (
    <section className="amby-whats-new-split">
      <div className="amby-whats-new-words">
        <h2>{texts.plugins.title}</h2>
        {texts.plugins.text.map((text) => (
          <p key={text}>{text}</p>
        ))}
      </div>
      <ul className="amby-whats-new-plugins">
        {rows.map(({ Icon, name, hint, official }) => (
          <li key={name}>
            <span className="amby-whats-new-plugin-icon" aria-hidden="true">
              <Icon className="size-4.5" />
            </span>
            <span className="min-w-0 flex-1">
              <strong>{name}</strong>
              <span>{hint}</span>
            </span>
            <Badge className="shrink-0" tone={official ? "accent" : "neutral"}>
              {t(official ? "settings.plugins.officialBadge" : "settings.plugins.thirdPartyBadge")}
            </Badge>
          </li>
        ))}
      </ul>
    </section>
  )
}

const PREVIEWS = ["light", "dark", "catppuccin", "gruvbox-light"] as const

function ThemesFeature({ texts }: { texts: FullTexts }) {
  const { t } = useTranslation()
  return (
    <section className="amby-whats-new-section">
      <div className="amby-whats-new-split amby-whats-new-split-heading">
        <h2>{texts.themes.title}</h2>
        <p>{texts.themes.text}</p>
      </div>
      <ul className="amby-whats-new-themes">
        {PREVIEWS.map((id) => {
          const tokens =
            id === "light" || id === "dark"
              ? STANDARD_THEME_PREVIEW[id]
              : BUILTIN_THEMES.find((item) => item.id === id)?.tokens
          const name =
            id === "light" || id === "dark"
              ? t(
                  id === "light"
                    ? "settings.appearance.themeLight"
                    : "settings.appearance.themeDark",
                )
              : id === "catppuccin"
                ? t("settings.appearance.themeCatppuccin")
                : t("settings.appearance.themeMaterialGruvbox")
          return (
            <li key={id}>
              <div
                aria-hidden="true"
                className="amby-whats-new-theme"
                style={tokens as React.CSSProperties | undefined}
              >
                <div>
                  <i />
                  <i />
                  <i />
                </div>
                <div>
                  <i />
                  <i />
                  <i />
                </div>
              </div>
              {name}
            </li>
          )
        })}
      </ul>
    </section>
  )
}

function LanguagesFeature({ texts }: { texts: FullTexts }) {
  return (
    <section className="amby-whats-new-section">
      <h2>{texts.languages.title}</h2>
      <ul className="amby-whats-new-languages">
        {SUPPORTED_LANGUAGES.filter(({ code }) => code !== "ru" && code !== "en").map(
          ({ code, nativeName }) => (
            <li key={code} lang={code}>
              {nativeName}
            </li>
          ),
        )}
      </ul>
    </section>
  )
}

const FEATURES: Record<FeatureArt, React.ComponentType<{ texts: FullTexts }>> = {
  plugins: PluginsFeature,
  themes: ThemesFeature,
  languages: LanguagesFeature,
}

/** What the installed release brought, and the ones before it. Works offline: the texts are in the app. */
export function WhatsNewPage() {
  const { t, i18n } = useTranslation()
  const headingId = React.useId()
  const language = i18n.language
  const previousVersion = useSettingsStore((s) => s.prefs.whatsNew.previousVersion)
  const [loaded, setLoaded] = React.useState<{ installed: string; texts: WhatsNewTexts } | null>(
    null,
  )

  React.useEffect(() => {
    let alive = true
    void Promise.all([getCurrentAppVersion(), loadWhatsNewTexts(language)]).then(
      ([installed, texts]) => alive && setLoaded({ installed, texts }),
    )
    return () => {
      alive = false
    }
  }, [language])

  if (!loaded) return <LazyEditorFallback bare />

  const { installed, texts } = loaded
  const { current, older } = pageReleases(installed, previousVersion)
  const release = texts[current.version]
  const full = "groups" in release ? release : null
  const date = (day: string) =>
    new Intl.DateTimeFormat(language, { dateStyle: "long", timeZone: "UTC" }).format(new Date(day))

  return (
    // The page itself scrolls, so the keyboard has to be able to reach it.
    <article className="amby-whats-new" aria-labelledby={headingId} tabIndex={0}>
      <div className="amby-whats-new-body">
        <header>
          <div>
            <img src="/app-icons/default.png" alt="" />
            <h1 id={headingId}>{t("whatsNew.title")}</h1>
            <p>{release.summary}</p>
          </div>
          <div className="amby-whats-new-version">
            <strong>{current.version}</strong>
            <time dateTime={current.date}>
              {t("whatsNew.released", { date: date(current.date) })}
            </time>
            {installed !== current.version && (
              <span>{t("whatsNew.installed", { version: installed })}</span>
            )}
          </div>
        </header>

        {full && (
          <>
            <div role="note" className="amby-whats-new-notice">
              <Info aria-hidden="true" className="size-4 shrink-0" />
              <p>
                <strong>{full.notice.title}</strong> {full.notice.text}
              </p>
              {current.noticeAction === "plugins" && (
                <Button type="button" variant="outline" onClick={openPluginSettings}>
                  {t("whatsNew.openPlugins")}
                </Button>
              )}
            </div>
            {current.features.map((id) => {
              const Feature = FEATURES[id]
              return <Feature key={id} texts={full} />
            })}
            <section className="amby-whats-new-section">
              <h2>{t("whatsNew.rest")}</h2>
              {full.groups.map(({ title, items }) => (
                <section key={title} className="amby-whats-new-group">
                  <h3>{title}</h3>
                  <ul>
                    {items.map((item) => (
                      <li key={item}>
                        <RichText text={item} />
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </section>
          </>
        )}

        {older.length > 0 && (
          <section className="amby-whats-new-section">
            <h2>{t("whatsNew.previous")}</h2>
            {older.map(({ version, date: day, skipped }) => (
              <details key={version} open={skipped}>
                <summary>
                  <ChevronRight aria-hidden="true" className="size-4 shrink-0" />
                  <strong>{version}</strong>
                  <time dateTime={day}>{date(day)}</time>
                </summary>
                <p>{texts[version].summary}</p>
              </details>
            ))}
          </section>
        )}

        <footer>
          <p>{t("whatsNew.reopenHint")}</p>
          <Button
            type="button"
            variant="outline"
            onClick={() => void openWebAddressInBrowser(CHANGELOG_URL)}
          >
            {t("whatsNew.allChanges")}
            <ExternalLink aria-hidden="true" className="size-4" />
          </Button>
        </footer>
      </div>
    </article>
  )
}
