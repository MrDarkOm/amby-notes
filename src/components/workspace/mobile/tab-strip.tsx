import * as React from "react"
import { useTranslation } from "react-i18next"
import { AnimatePresence, motion, useReducedMotion } from "motion/react"
import { Copy, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { mobileTransition } from "@/lib/motion-config"
import type { HeaderTab } from "../header-tabs"
import { useMobileShellStore } from "./use-mobile-shell-store"

const LONG_PRESS_MS = 450
const LONG_PRESS_MOVE_LIMIT_PX = 8

export interface TabStripProps {
  tabs: readonly HeaderTab[]
  activeTabKey: string
  onTabChange: (key: string) => void
  onTabClose: (key: string) => void
  onCloseOtherTabs: (key: string) => void
}

/**
 * Thin dynamic-width pill strip shown under the mobile header when 2+ tabs are open.
 * Supports horizontal scrolling with edge fades and long-press Close / Close others actions.
 */
export function TabStrip({
  tabs,
  activeTabKey,
  onTabChange,
  onTabClose,
  onCloseOtherTabs,
}: TabStripProps) {
  const { t } = useTranslation()
  const reducedMotion = useReducedMotion()
  const tabMenuKey = useMobileShellStore((s) => s.tabMenuKey)
  const setTabMenuKey = useMobileShellStore((s) => s.setTabMenuKey)

  const scrollRef = React.useRef<HTMLDivElement | null>(null)
  const wrapRef = React.useRef<HTMLDivElement | null>(null)
  const [fades, setFades] = React.useState<{ left: boolean; right: boolean }>({
    left: false,
    right: false,
  })
  const longPressTimerRef = React.useRef<number | null>(null)
  const pointerStartRef = React.useRef<{ x: number; y: number } | null>(null)
  const suppressClickKeyRef = React.useRef<string | null>(null)

  const clearLongPress = React.useCallback(() => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current)
      longPressTimerRef.current = null
    }
    pointerStartRef.current = null
  }, [])

  React.useEffect(() => clearLongPress, [clearLongPress])

  const updateFades = React.useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    const maxScroll = el.scrollWidth - el.clientWidth
    const left = maxScroll > 2 && el.scrollLeft > 1
    const right = maxScroll > 2 && el.scrollLeft < maxScroll - 1
    setFades((prev) => (prev.left === left && prev.right === right ? prev : { left, right }))
  }, [])

  React.useEffect(() => {
    if (tabs.length < 2) {
      if (tabMenuKey) setTabMenuKey(null)
      return
    }
    const raf = window.requestAnimationFrame(updateFades)
    window.addEventListener("resize", updateFades)
    return () => {
      window.cancelAnimationFrame(raf)
      window.removeEventListener("resize", updateFades)
    }
  }, [tabs.length, tabMenuKey, setTabMenuKey, updateFades])

  React.useEffect(() => {
    if (tabs.length < 2 || !activeTabKey) return
    const raf = window.requestAnimationFrame(() => {
      const container = scrollRef.current
      if (!container) return
      const activeChip = container.querySelector<HTMLElement>("[aria-selected='true']")
      if (activeChip) {
        const chip = activeChip.getBoundingClientRect()
        const strip = container.getBoundingClientRect()
        const delta = Math.min(0, chip.left - strip.left) + Math.max(0, chip.right - strip.right)
        if (delta) container.scrollBy({ left: delta, behavior: reducedMotion ? "auto" : "smooth" })
      }
      updateFades()
    })
    return () => window.cancelAnimationFrame(raf)
  }, [activeTabKey, tabs.length, reducedMotion, updateFades])

  React.useEffect(() => {
    if (!tabMenuKey) return
    const onPointerDown = (event: PointerEvent) => {
      if (
        wrapRef.current &&
        event.target instanceof Node &&
        !wrapRef.current.contains(event.target)
      ) {
        setTabMenuKey(null)
      }
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) setTabMenuKey(null)
    }
    window.addEventListener("pointerdown", onPointerDown)
    window.addEventListener("keydown", onKeyDown)
    return () => {
      window.removeEventListener("pointerdown", onPointerDown)
      window.removeEventListener("keydown", onKeyDown)
    }
  }, [tabMenuKey, setTabMenuKey])

  const menuTab = tabMenuKey ? (tabs.find((tab) => tab.key === tabMenuKey) ?? null) : null
  const fadeAttr =
    fades.left && fades.right ? "both" : fades.left ? "left" : fades.right ? "right" : "none"

  const reduce = Boolean(reducedMotion)
  const chipMotion = reduce
    ? { initial: { opacity: 0 }, animate: { opacity: 1 }, exit: { opacity: 0 } }
    : {
        initial: { opacity: 0, scale: 0.92 },
        animate: { opacity: 1, scale: 1 },
        exit: { opacity: 0, scale: 0.92 },
      }

  return (
    <AnimatePresence initial={false}>
      {tabs.length >= 2 ? (
        <motion.div
          key="tab-strip"
          ref={wrapRef}
          className="amby-mobile-tab-strip-wrap"
          data-mobile-tab-strip=""
          initial={reduce ? { opacity: 0 } : { opacity: 0, y: -6, scale: 0.97 }}
          animate={reduce ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1 }}
          exit={reduce ? { opacity: 0 } : { opacity: 0, y: -6, scale: 0.97 }}
          transition={mobileTransition("std", reducedMotion)}
        >
          <div
            className="amby-mobile-tab-strip-island"
            role="tablist"
            aria-label={t("tabs.tabList")}
          >
            <div
              ref={scrollRef}
              className="amby-mobile-tab-strip-scroll"
              data-hscroll=""
              data-fade={fadeAttr}
              onScroll={updateFades}
            >
              <AnimatePresence initial={false}>
                {tabs.map((tab) => {
                  const isActive = tab.key === activeTabKey
                  const label = tab.title || t("defaults.untitled")
                  return (
                    <Button
                      key={tab.key}
                      type="button"
                      variant="ghost"
                      role="tab"
                      aria-selected={isActive}
                      aria-label={t("mobile.tabs.tabLabel", { title: label })}
                      className={
                        isActive ? "amby-mobile-tab-chip is-active" : "amby-mobile-tab-chip"
                      }
                      data-mobile-tab-key={tab.key}
                      {...chipMotion}
                      transition={mobileTransition("std", reducedMotion)}
                      onPointerDown={(event) => {
                        if (event.button !== 0) return
                        suppressClickKeyRef.current = null
                        clearLongPress()
                        pointerStartRef.current = { x: event.clientX, y: event.clientY }
                        longPressTimerRef.current = window.setTimeout(() => {
                          longPressTimerRef.current = null
                          suppressClickKeyRef.current = tab.key
                          setTabMenuKey(tab.key)
                        }, LONG_PRESS_MS)
                      }}
                      onPointerMove={(event) => {
                        const start = pointerStartRef.current
                        if (!start) return
                        if (
                          Math.abs(event.clientX - start.x) > LONG_PRESS_MOVE_LIMIT_PX ||
                          Math.abs(event.clientY - start.y) > LONG_PRESS_MOVE_LIMIT_PX
                        ) {
                          clearLongPress()
                        }
                      }}
                      onPointerUp={clearLongPress}
                      onPointerCancel={clearLongPress}
                      onContextMenu={(event) => {
                        event.preventDefault()
                        clearLongPress()
                        setTabMenuKey(tab.key)
                      }}
                      onClick={() => {
                        if (suppressClickKeyRef.current === tab.key) {
                          suppressClickKeyRef.current = null
                          return
                        }
                        setTabMenuKey(null)
                        onTabChange(tab.key)
                      }}
                    >
                      <span className="amby-mobile-tab-chip-label">{label}</span>
                    </Button>
                  )
                })}
              </AnimatePresence>
            </div>
          </div>

          <AnimatePresence>
            {menuTab ? (
              <motion.div
                className="amby-mobile-tab-menu-slot z-popover"
                initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -6, scale: 0.97 }}
                animate={reducedMotion ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1 }}
                exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -6, scale: 0.97 }}
                transition={mobileTransition("fast", reducedMotion)}
              >
                <div
                  className="amby-mobile-tab-menu"
                  role="group"
                  aria-label={t("mobile.tabs.tabActions", {
                    title: menuTab.title || t("defaults.untitled"),
                  })}
                >
                  <div className="amby-mobile-tab-menu-title">
                    {menuTab.title || t("defaults.untitled")}
                  </div>
                  <Button
                    type="button"
                    variant="row"
                    className="amby-mobile-tab-menu-btn"
                    data-mobile-action="close-tab"
                    onClick={() => {
                      setTabMenuKey(null)
                      onTabClose(menuTab.key)
                    }}
                  >
                    <X className="size-4" />
                    <span>{t("tabs.closeTab")}</span>
                  </Button>
                  <Button
                    type="button"
                    variant="row"
                    className="amby-mobile-tab-menu-btn"
                    data-mobile-action="close-other-tabs"
                    onClick={() => {
                      setTabMenuKey(null)
                      onCloseOtherTabs(menuTab.key)
                    }}
                  >
                    <Copy className="size-4" />
                    <span>{t("tabs.closeOthers")}</span>
                  </Button>
                </div>
              </motion.div>
            ) : null}
          </AnimatePresence>
        </motion.div>
      ) : null}
    </AnimatePresence>
  )
}
