import { Button } from "@/components/ui/button"
import { useTranslation } from "react-i18next"
import {
  BookOpen,
  ChevronDown,
  ChevronsUpDown,
  ExternalLink,
  Folder,
  PanelLeft,
} from "lucide-react"

const MOBILE_DOCS_URL = "https://ambynotes.com/docs/mobile"

export function MobileHelpSheetContent({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation()

  const openDocs = () => {
    onClose()
    window.open(MOBILE_DOCS_URL, "_blank", "noopener,noreferrer")
  }

  return (
    <div className="amby-mobile-sheet-list amby-mobile-help-content">
      <Button
        variant="custom"
        type="button"
        className="amby-mobile-help-docs-card"
        data-mobile-action="open-mobile-docs"
        onClick={openDocs}
      >
        <span className="amby-mobile-help-docs-icon" aria-hidden="true">
          <BookOpen className="size-4" />
        </span>
        <span className="amby-mobile-row-main">
          <span className="amby-mobile-row-title">{t("mobile.help.docsTitle")}</span>
          <span className="amby-mobile-row-meta">{t("mobile.help.docsSubtitle")}</span>
        </span>
        <ExternalLink className="size-4 shrink-0 text-fg-muted" aria-hidden="true" />
      </Button>

      <div className="amby-mobile-card amby-mobile-help-gestures">
        <p className="amby-mobile-search-heading">{t("mobile.help.gesturesHeading")}</p>
        <div className="amby-mobile-help-gesture">
          <PanelLeft className="size-4 shrink-0 text-fg-subtle" aria-hidden="true" />
          <span>{t("mobile.help.gesturePanels")}</span>
        </div>
        <div className="amby-mobile-help-gesture">
          <Folder className="size-4 shrink-0 text-fg-subtle" aria-hidden="true" />
          <span>{t("mobile.help.gesturePath")}</span>
        </div>
        <div className="amby-mobile-help-gesture">
          <ChevronsUpDown className="size-4 shrink-0 text-fg-subtle" aria-hidden="true" />
          <span>{t("mobile.help.gestureLongPress")}</span>
        </div>
        <div className="amby-mobile-help-gesture">
          <ChevronDown className="size-4 shrink-0 text-fg-subtle" aria-hidden="true" />
          <span>{t("mobile.help.gestureSheet")}</span>
        </div>
      </div>

      <p className="amby-mobile-help-version">{t("mobile.help.versionFooter")}</p>
    </div>
  )
}
