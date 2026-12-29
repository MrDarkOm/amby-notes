import { useTranslation } from "react-i18next"
import { motion, useReducedMotion } from "motion/react"
import { Ellipsis, Plus, Search } from "lucide-react"
import { Button } from "@/components/ui/button"
import { mobileTransition } from "@/lib/motion-config"
import type { MobileSheetKind } from "./use-mobile-shell-store"

export interface BottomIslandsProps {
  tabCount: number
  hidden: boolean
  activeSheet?: MobileSheetKind | null
  onOpenSearch: () => void
  onOpenCreate: () => void
  onOpenMenu: () => void
  onOpenTabs: () => void
}

/**
 * The floating bottom chrome: a pill with Tabs [N] · Search · More on the left and the round
 * "+" on the right. Undo and Redo are on the keyboard toolbar.
 */
export function BottomIslands({
  tabCount,
  hidden,
  activeSheet = null,
  onOpenSearch,
  onOpenCreate,
  onOpenMenu,
  onOpenTabs,
}: BottomIslandsProps) {
  const { t } = useTranslation()
  const reducedMotion = useReducedMotion()
  const displayTabCount = Math.max(1, tabCount)
  const press = reducedMotion
    ? {}
    : { whileTap: { scale: 0.92 }, transition: mobileTransition("fast", false) }

  return (
    <motion.div
      className="amby-mobile-bottom-wrap z-sticky"
      data-mobile-bottom-islands=""
      data-hidden={hidden ? "true" : "false"}
      initial={false}
      animate={
        reducedMotion
          ? { opacity: hidden ? 0 : 1 }
          : { y: hidden ? "140%" : 0, opacity: hidden ? 0 : 1 }
      }
      transition={mobileTransition("std", reducedMotion)}
    >
      <nav
        className="amby-mobile-unified-island"
        data-mobile-unified-island=""
        aria-label={t("mobile.navigation.label")}
      >
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="amby-mobile-unified-btn"
          data-mobile-action="tabs"
          {...press}
          onClick={onOpenTabs}
          aria-label={t("mobile.navigation.openTabsCount", { count: displayTabCount })}
        >
          <span className="amby-mobile-tab-count-box" aria-hidden="true">
            {displayTabCount}
          </span>
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="amby-mobile-unified-btn"
          data-mobile-action="search"
          {...press}
          onClick={onOpenSearch}
          aria-label={t("actions.search")}
        >
          <Search className="size-4" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="amby-mobile-unified-btn"
          data-mobile-action="menu"
          aria-current={activeSheet === "menu" ? "page" : undefined}
          {...press}
          onClick={onOpenMenu}
          aria-label={t("mobile.navigation.menu")}
        >
          <Ellipsis className="size-5" />
        </Button>
      </nav>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="amby-mobile-create-btn"
        data-mobile-action="create"
        {...press}
        onClick={onOpenCreate}
        aria-label={t("common.create")}
      >
        <Plus className="size-6" />
      </Button>
    </motion.div>
  )
}
