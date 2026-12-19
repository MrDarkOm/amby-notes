import { useTranslation } from "react-i18next"
import { motion, useReducedMotion } from "motion/react"
import { Plus, Redo2, Search, Settings2, Undo2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { mobileTransition } from "@/lib/motion-config"
import { useMobileChromeStore } from "./mobile-chrome-store"
import type { MobileSheetKind } from "./use-mobile-shell-store"

export interface BottomIslandsProps {
  /** Override viewport width (kept for deterministic tests). */
  viewportWidth?: number
  isNoteScreen: boolean
  tabCount: number
  hidden: boolean
  activeSheet?: MobileSheetKind | null
  onOpenSearch: () => void
  onOpenCreate: () => void
  onOpenMenu: () => void
  onOpenTabs: () => void
}

/**
 * Single unified floating bottom island for the mobile shell:
 * Undo · Redo · Search · + · Tabs [N] · Menu (all icon-only, fixed geometry).
 * Undo and Redo stay visible and visually disabled when unavailable.
 */
export function BottomIslands({
  isNoteScreen,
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

  const canUndo = useMobileChromeStore((s) => s.canUndo)
  const canRedo = useMobileChromeStore((s) => s.canRedo)
  const undo = useMobileChromeStore((s) => s.undo)
  const redo = useMobileChromeStore((s) => s.redo)

  const actionableUndo = isNoteScreen && canUndo && Boolean(undo)
  const actionableRedo = isNoteScreen && canRedo && Boolean(redo)
  const displayTabCount = Math.max(1, tabCount)

  const press = (scale: number) =>
    reducedMotion ? {} : { whileTap: { scale }, transition: mobileTransition("fast", false) }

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
          disabled={!actionableUndo}
          className="amby-mobile-unified-btn"
          data-mobile-action="undo"
          {...(actionableUndo ? press(0.92) : {})}
          onClick={() => undo?.()}
          aria-label={t("mobile.navigation.undo")}
        >
          <Undo2 className="size-4" />
        </Button>

        <Button
          type="button"
          variant="ghost"
          size="icon"
          disabled={!actionableRedo}
          className="amby-mobile-unified-btn"
          data-mobile-action="redo"
          {...(actionableRedo ? press(0.92) : {})}
          onClick={() => redo?.()}
          aria-label={t("mobile.navigation.redo")}
        >
          <Redo2 className="size-4" />
        </Button>

        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="amby-mobile-unified-btn"
          data-mobile-action="search"
          {...press(0.92)}
          onClick={onOpenSearch}
          aria-label={t("actions.search")}
        >
          <Search className="size-4" />
        </Button>

        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="amby-mobile-create-btn amby-mobile-unified-create-btn"
          data-mobile-action="create"
          {...press(0.92)}
          onClick={onOpenCreate}
          aria-label={t("common.create")}
        >
          <Plus className="size-5" />
        </Button>

        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="amby-mobile-unified-btn"
          data-mobile-action="tabs"
          {...press(0.92)}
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
          data-mobile-action="menu"
          aria-current={activeSheet === "menu" ? "page" : undefined}
          {...press(0.92)}
          onClick={onOpenMenu}
          aria-label={t("mobile.navigation.menu")}
        >
          <Settings2 className="size-4" />
        </Button>
      </nav>
    </motion.div>
  )
}
