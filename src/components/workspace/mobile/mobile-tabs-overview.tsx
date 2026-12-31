import * as React from "react"
import { useTranslation } from "react-i18next"
import { AnimatePresence, motion, useReducedMotion } from "motion/react"
import { Check, ChevronDown, Copy, FileText, Plus, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { mobileTransition } from "@/lib/motion-config"
import { isEnterKey } from "@/lib/keyboard"
import type { HeaderTab } from "../header-tabs"

export interface MobileTabsOverviewProps {
  tabs: readonly HeaderTab[]
  activeTabKey: string
  onSelectTab: (key: string) => void
  onCloseTab: (key: string) => void
  onCloseAllTabs: () => void
  onNewTab: () => void
  onDone: () => void
}

/**
 * Full-screen two-column tab overview grid for the mobile shell.
 * Bottom bar provides New tab (+), tab count menu (New tab / Close all), and Done.
 */
export function MobileTabsOverview({
  tabs,
  activeTabKey,
  onSelectTab,
  onCloseTab,
  onCloseAllTabs,
  onNewTab,
  onDone,
}: MobileTabsOverviewProps) {
  const { t } = useTranslation()
  const reducedMotion = useReducedMotion()
  const [menuOpen, setMenuOpen] = React.useState(false)

  React.useEffect(() => {
    if (!menuOpen) return
    const dismiss = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return
      event.preventDefault()
      setMenuOpen(false)
    }
    document.addEventListener("keydown", dismiss)
    return () => document.removeEventListener("keydown", dismiss)
  }, [menuOpen])

  const countLabel = t("mobile.tabs.countLabel", { count: tabs.length })

  return (
    <motion.div
      className="amby-mobile-tgrid z-dialog"
      data-mobile-tabs-overview=""
      role="dialog"
      aria-modal="true"
      aria-label={t("tabs.tabList")}
      initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.98 }}
      animate={reducedMotion ? { opacity: 1 } : { opacity: 1, scale: 1 }}
      exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.98 }}
      transition={mobileTransition("std", reducedMotion)}
    >
      <div className="amby-mobile-tgrid-scroll">
        {tabs.length === 0 ? (
          <div className="amby-mobile-search-empty">
            <Copy className="size-8" aria-hidden="true" />
            <p>{t("mobile.tabs.empty")}</p>
          </div>
        ) : (
          <div className="amby-mobile-tgrid-grid">
            {tabs.map((tab) => {
              const isActive = tab.key === activeTabKey
              const label = tab.title || t("defaults.untitled")
              return (
                <div key={tab.key} className="amby-mobile-tgrid-item">
                  <div
                    role="button"
                    tabIndex={0}
                    data-mobile-tab-card={tab.key}
                    aria-label={t("mobile.tabs.tabLabel", { title: label })}
                    className={
                      isActive ? "amby-mobile-tgrid-card is-active" : "amby-mobile-tgrid-card"
                    }
                    onClick={() => {
                      onSelectTab(tab.key)
                      onDone()
                    }}
                    onKeyDown={(event) => {
                      if (isEnterKey(event) || event.key === " ") {
                        event.preventDefault()
                        onSelectTab(tab.key)
                        onDone()
                      }
                    }}
                  >
                    <Button
                      variant="custom"
                      type="button"
                      className="amby-mobile-tgrid-close"
                      data-mobile-action="tgrid-close"
                      aria-label={t("tabs.closeTab")}
                      onClick={(event) => {
                        event.stopPropagation()
                        onCloseTab(tab.key)
                      }}
                    >
                      <X className="size-3.5" />
                    </Button>
                    <div className="amby-mobile-tgrid-preview" aria-hidden="true">
                      <FileText className="size-7 text-fg-subtle" />
                    </div>
                  </div>
                  <div className="amby-mobile-tgrid-caption">{label}</div>
                </div>
              )
            })}
          </div>
        )}
      </div>

      <div className="amby-mobile-bottom-wrap">
        <nav className="amby-mobile-unified-island" aria-label={t("tabs.tabList")}>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="amby-mobile-unified-btn"
            data-mobile-action="tgrid-done"
            aria-label={t("common.done")}
            onClick={onDone}
          >
            <Check className="size-5" />
          </Button>
          <span className="amby-mobile-island-divider" aria-hidden="true" />
          <Button
            variant="custom"
            type="button"
            className="amby-mobile-tgrid-count-btn"
            data-mobile-action="tgrid-menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((prev) => !prev)}
          >
            <span>{countLabel}</span>
            <ChevronDown className="size-4" aria-hidden="true" />
          </Button>
        </nav>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="amby-mobile-create-btn"
          data-mobile-action="tgrid-new-tab"
          aria-label={t("tabs.newTab")}
          onClick={onNewTab}
        >
          <Plus className="size-6" />
        </Button>
      </div>

      <AnimatePresence>
        {menuOpen ? (
          <motion.div
            className="amby-mobile-tgrid-menu-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={mobileTransition("fast", reducedMotion)}
            onClick={() => setMenuOpen(false)}
          >
            <motion.div
              className="amby-mobile-tgrid-menu-sheet"
              role="dialog"
              aria-label={countLabel}
              initial={reducedMotion ? { opacity: 0 } : { y: "100%" }}
              animate={reducedMotion ? { opacity: 1 } : { y: 0 }}
              exit={reducedMotion ? { opacity: 0 } : { y: "100%" }}
              transition={mobileTransition("sheet", reducedMotion)}
              onClick={(event) => event.stopPropagation()}
            >
              <div className="amby-mobile-sheet-handle" aria-hidden="true" />
              <div className="amby-mobile-card">
                <Button
                  type="button"
                  variant="row"
                  className="amby-mobile-sheet-row"
                  onClick={() => {
                    setMenuOpen(false)
                    onNewTab()
                  }}
                >
                  <Plus className="size-4" />
                  <span>{t("tabs.newTab")}</span>
                </Button>
              </div>
              {tabs.length > 0 ? (
                <div className="amby-mobile-card">
                  <Button
                    type="button"
                    variant="danger"
                    className="amby-mobile-sheet-row"
                    onClick={() => {
                      setMenuOpen(false)
                      onCloseAllTabs()
                      onDone()
                    }}
                  >
                    <X className="size-4" />
                    <span>{t("tabs.closeAll")}</span>
                  </Button>
                </div>
              ) : null}
            </motion.div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </motion.div>
  )
}
