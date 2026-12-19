import { useTranslation } from "react-i18next"
import { motion, useReducedMotion } from "motion/react"
import {
  ArrowLeft,
  CalendarDays,
  ChevronRight,
  FilePlus,
  FileText,
  FolderPlus,
  LayoutGrid,
  Search,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { mobileTransition } from "@/lib/motion-config"

export interface MobileNewTabScreenProps {
  onClose: () => void
  onNewNote: () => void
  onFromTemplate?: () => void
  onDailyNote?: () => void
  onNewFolder: () => void
  onSearch: () => void
}

/**
 * Mobile New Tab start screen opened from the "+" action in the Tab Overview grid.
 */
export function MobileNewTabScreen({
  onClose,
  onNewNote,
  onFromTemplate,
  onDailyNote,
  onNewFolder,
  onSearch,
}: MobileNewTabScreenProps) {
  const { t } = useTranslation()
  const reducedMotion = useReducedMotion()

  return (
    <motion.div
      className="amby-mobile-settings z-dialog"
      data-mobile-new-tab=""
      role="dialog"
      aria-modal="true"
      aria-label={t("tabs.newTab")}
      initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 10 }}
      animate={reducedMotion ? { opacity: 1 } : { opacity: 1, y: 0 }}
      exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 10 }}
      transition={mobileTransition("std", reducedMotion)}
    >
      <header className="amby-mobile-settings-topbar">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="amby-mobile-touch-btn amby-mobile-round-btn"
          data-mobile-action="new-tab-back"
          aria-label={t("mobile.navigation.back")}
          onClick={onClose}
        >
          <ArrowLeft className="size-5" />
        </Button>
        <h2 className="amby-mobile-settings-title">{t("tabs.newTab")}</h2>
        <span className="size-11 shrink-0" aria-hidden="true" />
      </header>

      <div className="amby-mobile-settings-body">
        <section className="amby-mobile-settings-section">
          <p className="amby-mobile-search-heading">{t("mobile.newTab.actionsHeading")}</p>
          <div className="amby-mobile-card">
            <Button
              variant="custom"
              type="button"
              className="amby-mobile-vault-row"
              data-mobile-action="ntab-new-note"
              onClick={() => {
                onClose()
                onNewNote()
              }}
            >
              <span className="amby-mobile-vault-trigger-icon" aria-hidden="true">
                <FilePlus className="size-4" />
              </span>
              <span className="amby-mobile-row-main">
                <span className="amby-mobile-row-title">{t("mobile.sheets.newNote")}</span>
                <span className="amby-mobile-row-meta">{t("mobile.newTab.newNoteHint")}</span>
              </span>
              <ChevronRight className="size-4 shrink-0 text-fg-muted" aria-hidden="true" />
            </Button>

            {onFromTemplate ? (
              <Button
                variant="custom"
                type="button"
                className="amby-mobile-vault-row"
                onClick={() => {
                  onClose()
                  onFromTemplate()
                }}
              >
                <span className="amby-mobile-row-icon" aria-hidden="true">
                  <FileText className="size-4" />
                </span>
                <span className="amby-mobile-row-main">
                  <span className="amby-mobile-row-title">{t("mobile.sheets.fromTemplate")}</span>
                  <span className="amby-mobile-row-meta">{t("mobile.newTab.templateHint")}</span>
                </span>
                <ChevronRight className="size-4 shrink-0 text-fg-muted" aria-hidden="true" />
              </Button>
            ) : null}

            {onDailyNote ? (
              <Button
                variant="custom"
                type="button"
                className="amby-mobile-vault-row"
                onClick={() => {
                  onClose()
                  onDailyNote()
                }}
              >
                <span className="amby-mobile-row-icon" aria-hidden="true">
                  <CalendarDays className="size-4" />
                </span>
                <span className="amby-mobile-row-main">
                  <span className="amby-mobile-row-title">{t("mobile.sheets.dailyNote")}</span>
                  <span className="amby-mobile-row-meta">{t("mobile.newTab.dailyHint")}</span>
                </span>
                <ChevronRight className="size-4 shrink-0 text-fg-muted" aria-hidden="true" />
              </Button>
            ) : null}

            <Button
              variant="custom"
              type="button"
              className="amby-mobile-vault-row"
              onClick={() => {
                onClose()
                onNewFolder()
              }}
            >
              <span className="amby-mobile-row-icon" aria-hidden="true">
                <FolderPlus className="size-4" />
              </span>
              <span className="amby-mobile-row-main">
                <span className="amby-mobile-row-title">{t("mobile.sheets.newFolder")}</span>
                <span className="amby-mobile-row-meta">{t("mobile.newTab.newFolderHint")}</span>
              </span>
              <ChevronRight className="size-4 shrink-0 text-fg-muted" aria-hidden="true" />
            </Button>

            <Button
              variant="custom"
              type="button"
              className="amby-mobile-vault-row"
              data-mobile-action="ntab-search"
              onClick={() => {
                onClose()
                onSearch()
              }}
            >
              <span className="amby-mobile-row-icon" aria-hidden="true">
                <Search className="size-4" />
              </span>
              <span className="amby-mobile-row-main">
                <span className="amby-mobile-row-title">{t("mobile.newTab.openFile")}</span>
                <span className="amby-mobile-row-meta">{t("mobile.newTab.openFileHint")}</span>
              </span>
              <ChevronRight className="size-4 shrink-0 text-fg-muted" aria-hidden="true" />
            </Button>

            <div className="amby-mobile-vault-row" aria-disabled="true">
              <span className="amby-mobile-row-icon" aria-hidden="true">
                <LayoutGrid className="size-4" />
              </span>
              <span className="amby-mobile-row-main">
                <span className="amby-mobile-row-title">{t("mobile.newTab.newCanvas")}</span>
                <span className="amby-mobile-row-meta">{t("mobile.desktopOnly.title")}</span>
              </span>
              <span className="amby-mobile-badge">{t("mobile.newTab.desktopBadge")}</span>
            </div>
          </div>
        </section>
      </div>
    </motion.div>
  )
}
