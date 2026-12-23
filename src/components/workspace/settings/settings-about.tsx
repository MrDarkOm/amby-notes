import * as React from "react"
import { useTranslation } from "react-i18next"
import { Download, Info, Scale, Sparkles } from "lucide-react"
import { Button } from "@/components/ui/button"
import { getCurrentAppVersion } from "@/lib/app-updater"
import { openWebAddressInBrowser } from "../tiptap/external-open"
import { Row, SettingsGroup } from "./settings-common"
import { EmojiLicenses } from "./emoji-licenses"
import { StartOverSettings } from "./settings-start-over"

const SOURCE_CODE_URL = "https://github.com/MrDarkOm/amby-notes"

/** Settings → About: updates with the current version and its page, then `children` (diagnostics), then the
 * licenses (Amby's own with its source, and the bundled open ones), and Start over last. */
export function AboutSettings({
  updates,
  onOpenWhatsNew,
  children,
}: {
  updates?: React.ReactNode
  /** Missing without an open vault: the page is one of its tabs. */
  onOpenWhatsNew?: () => void
  children?: React.ReactNode
}) {
  const { t } = useTranslation()
  const [version, setVersion] = React.useState("")

  React.useEffect(() => {
    let alive = true
    void getCurrentAppVersion().then((next) => alive && setVersion(next))
    return () => {
      alive = false
    }
  }, [])

  return (
    <>
      <SettingsGroup title={t("settings.groups.updates")} icon={Download}>
        <Row label={t("settings.updates.currentVersion")}>
          <span data-testid="about-version" className="text-ui tabular-nums text-fg-muted">
            {version}
          </span>
        </Row>
        {onOpenWhatsNew && (
          <Row label={t("whatsNew.settingsLabel")} hint={t("whatsNew.settingsHint")}>
            <Button type="button" size="sm" variant="outline" onClick={onOpenWhatsNew}>
              <Sparkles aria-hidden="true" className="size-3.5" />
              {t("whatsNew.tab")}
            </Button>
          </Row>
        )}
        {updates}
      </SettingsGroup>
      {children}
      <SettingsGroup title={t("settings.updates.licenses")} icon={Scale}>
        <Row label={t("settings.updates.license")} hint={t("settings.updates.licenseHint")}>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => void openWebAddressInBrowser(SOURCE_CODE_URL)}
          >
            {t("settings.updates.sourceAction")}
          </Button>
        </Row>
        <EmojiLicenses />
      </SettingsGroup>
      <SettingsGroup title={t("settings.about.app")} icon={Info}>
        <StartOverSettings />
      </SettingsGroup>
    </>
  )
}
