import * as React from "react"
import { useTranslation } from "react-i18next"
import { AnimatePresence, animate, motion, useReducedMotion } from "motion/react"
import { ArrowLeft, Bell, CloudCheck, CloudOff, CloudUpload, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { motionTransitions, mobileIslandMotion, mobileTransition } from "@/lib/motion-config"
import type { NoticeLevel } from "../notices/notice-look"
import type { RefreshSyncState } from "../sync/use-refresh-sync"
import { useMobileShellStore } from "./use-mobile-shell-store"

export interface MobileCrumb {
  label: string
  path: string
  kind: "folder" | "note"
}

export interface HeaderIslandsProps {
  title: string
  crumbs: readonly MobileCrumb[]
  canGoBack: boolean
  canGoForward: boolean
  onBack: () => void
  onForward: () => void
  onOpenCrumb: (crumb: MobileCrumb) => void
  syncState: RefreshSyncState
  noticesCount: number
  noticesLevel: NoticeLevel | null
  onOpenNotices: () => void
  hidden: boolean
  children?: React.ReactNode
}

/**
 * Floating top chrome for the mobile shell: Back/Forward island (only with history), Title island
 * expanding to a scrollable breadcrumb path, and Sync/Notifications island.
 */
export function HeaderIslands({
  title,
  crumbs,
  canGoBack,
  onBack,
  onOpenCrumb,
  syncState,
  noticesCount,
  noticesLevel,
  onOpenNotices,
  hidden,
  children,
}: HeaderIslandsProps) {
  const { t } = useTranslation()
  const reducedMotion = useReducedMotion()
  const pathExpanded = useMobileShellStore((s) => s.pathExpanded)
  const setPathExpanded = useMobileShellStore((s) => s.setPathExpanded)
  const crumbsRef = React.useRef<HTMLElement | null>(null)

  const hasCrumbs = crumbs.length > 0
  const expanded = pathExpanded && hasCrumbs
  const navCount = 1
  const showNavIsland = !expanded
  const syncConfigured = syncState !== "local" && syncState !== "checking"
  const SyncIcon = !syncConfigured
    ? Bell
    : syncState === "problem"
      ? CloudOff
      : syncState === "synced"
        ? CloudCheck
        : CloudUpload
  const showNotifIsland = !expanded

  const titleIslandRef = React.useRef<HTMLDivElement | null>(null)
  // What is on screen now: the title island's insets within its row, and the state they belong to.
  const visualRef = React.useRef<{ left: number; right: number; expanded: boolean } | null>(null)

  React.useEffect(() => {
    if (!hasCrumbs && pathExpanded) setPathExpanded(false)
  }, [hasCrumbs, pathExpanded, setPathExpanded])

  React.useLayoutEffect(() => {
    const island = titleIslandRef.current
    const row = island?.parentElement
    if (!island || !row) return
    const from = visualRef.current
    island.style.margin = ""
    const rowRect = row.getBoundingClientRect()
    const rect = island.getBoundingClientRect()
    if (rowRect.width <= 0) {
      visualRef.current = null
      return
    }
    const to = { left: rect.left - rowRect.left, right: rowRect.right - rect.right, expanded }
    visualRef.current = to
    if (!from || from.expanded === expanded || reducedMotion) return

    // Animate flex margins instead of scaleX so pill corners, borders and content never stretch.
    const apply = (progress: number) => {
      const left = (from.left - to.left) * (1 - progress)
      const right = (from.right - to.right) * (1 - progress)
      island.style.marginLeft = `${left}px`
      island.style.marginRight = `${right}px`
      visualRef.current = { left: to.left + left, right: to.right + right, expanded }
    }
    apply(0)
    const controls = animate(0, 1, {
      ...mobileTransition("std", reducedMotion),
      onUpdate: apply,
      onComplete: () => {
        island.style.margin = ""
      },
    })
    return () => controls.stop()
  }, [expanded, navCount, reducedMotion])

  React.useEffect(() => {
    if (!expanded) return
    const raf = window.requestAnimationFrame(() => {
      const el = crumbsRef.current
      if (el) el.scrollLeft = el.scrollWidth
    })
    return () => window.cancelAnimationFrame(raf)
  }, [expanded])

  // Islands that come and go with the path (Back/Forward, sync): the prototype's scale-and-fade.
  const islandIn = reducedMotion
    ? {
        initial: { opacity: 0 },
        animate: { opacity: 1 },
        exit: { opacity: 0 },
        transition: motionTransitions.instant,
      }
    : mobileIslandMotion()
  const pathIn = reducedMotion
    ? { initial: { opacity: 0 }, animate: { opacity: 1 } }
    : { initial: { opacity: 0, y: 6 }, animate: { opacity: 1, y: 0 } }
  const pathTransition = mobileTransition("std", reducedMotion)

  const notifLabel =
    noticesCount > 0
      ? t("mobile.header.syncAndNoticesCount", { count: noticesCount })
      : t("mobile.header.syncAndNotices")

  return (
    <motion.div
      className="amby-mobile-header-wrap z-sticky"
      data-mobile-header-islands=""
      data-hidden={hidden ? "true" : "false"}
      initial={false}
      animate={
        reducedMotion
          ? { opacity: hidden ? 0 : 1 }
          : { y: hidden ? "-120%" : 0, opacity: hidden ? 0 : 1 }
      }
      transition={mobileTransition("std", reducedMotion)}
    >
      <header
        className="amby-mobile-header-row"
        style={{ position: "relative" }}
        data-path-expanded={expanded ? "true" : "false"}
      >
        <AnimatePresence initial={false} mode="popLayout">
          {showNavIsland ? (
            <motion.div
              key="nav-island"
              {...islandIn}
              className="amby-mobile-island amby-mobile-nav-island"
              data-mobile-nav-island=""
              data-count={navCount}
              role="group"
              aria-label={t("mobile.navigation.history")}
            >
              <Button
                type="button"
                variant="ghost"
                size="icon"
                disabled={!canGoBack}
                className="amby-mobile-touch-btn amby-mobile-round-btn"
                data-mobile-action="back"
                onClick={onBack}
                aria-label={t("mobile.navigation.back")}
              >
                <ArrowLeft className="size-4" />
              </Button>
            </motion.div>
          ) : null}
        </AnimatePresence>

        <div
          ref={titleIslandRef}
          className="amby-mobile-island amby-mobile-title-island"
          data-mobile-title-island=""
          data-expanded={expanded ? "true" : "false"}
        >
          <AnimatePresence initial={false} mode="popLayout">
            {expanded ? (
              <motion.div
                key="path-bar"
                {...pathIn}
                transition={pathTransition}
                className="amby-mobile-path-bar"
                data-mobile-path-bar=""
              >
                <nav
                  ref={crumbsRef}
                  className="amby-mobile-breadcrumbs"
                  data-hscroll=""
                  aria-label={t("mobile.header.pathLabel")}
                >
                  {crumbs.map((crumb, index) => {
                    const isCurrent = index === crumbs.length - 1
                    return (
                      <React.Fragment key={`${crumb.kind}:${crumb.path}:${index}`}>
                        {index > 0 ? (
                          <span className="amby-mobile-crumb-sep" aria-hidden="true">
                            ›
                          </span>
                        ) : null}
                        <Button
                          type="button"
                          variant="ghost"
                          className={
                            isCurrent
                              ? "amby-mobile-crumb-btn amby-mobile-crumb-current"
                              : "amby-mobile-crumb-btn"
                          }
                          data-mobile-crumb-kind={crumb.kind}
                          onClick={() => {
                            onOpenCrumb(crumb)
                            setPathExpanded(false)
                          }}
                        >
                          {crumb.label}
                        </Button>
                      </React.Fragment>
                    )
                  })}
                </nav>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="amby-mobile-touch-btn amby-mobile-round-btn"
                  data-mobile-action="collapse-path"
                  onClick={() => setPathExpanded(false)}
                  aria-label={t("mobile.header.collapsePath")}
                >
                  <X className="size-4" />
                </Button>
              </motion.div>
            ) : hasCrumbs ? (
              <Button
                key="title-trigger"
                type="button"
                variant="ghost"
                className="amby-mobile-title-trigger"
                data-mobile-action="expand-path"
                aria-expanded={false}
                aria-label={t("mobile.header.showPath", { title })}
                onClick={() => setPathExpanded(true)}
              >
                <span className="amby-mobile-title-text">{title}</span>
              </Button>
            ) : (
              <div key="title-static" className="amby-mobile-title-static">
                <span className="amby-mobile-title-text">{title}</span>
              </div>
            )}
          </AnimatePresence>
        </div>

        <AnimatePresence initial={false} mode="popLayout">
          {showNotifIsland ? (
            <motion.div
              key="notif-island"
              {...islandIn}
              className="amby-mobile-island amby-mobile-notif-island"
              data-mobile-notif-island=""
            >
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="amby-mobile-touch-btn amby-mobile-round-btn amby-mobile-sync-btn"
                data-mobile-action="open-notices"
                data-sync-state={syncState}
                onClick={onOpenNotices}
                aria-label={notifLabel}
              >
                <SyncIcon className="size-5" data-mobile-cloud="" />
                {noticesCount > 0 ? (
                  <span
                    className="amby-mobile-notif-dot"
                    data-mobile-notif-dot={noticesLevel ?? "info"}
                    aria-hidden="true"
                  />
                ) : null}
              </Button>
            </motion.div>
          ) : null}
        </AnimatePresence>
      </header>
      {children}
    </motion.div>
  )
}
