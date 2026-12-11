"use client"

import * as React from "react"
import { AnimatePresence, motion } from "motion/react"
import { useSettingsStore } from "@/components/workspace/use-settings-store"
import { motionTransitions } from "@/lib/motion-config"

import { Kbd } from "./primitives"
import { cn } from "@/lib/utils"

type TooltipSide = "left" | "right" | "top" | "bottom"

let ruler: HTMLDivElement | null = null
function measureTooltip(content: string): { width: number; height: number } {
  if (typeof document === "undefined" || !document.body) {
    const estimated = Math.min(Math.max(content.length * 7.5, 60), 320)
    return { width: estimated, height: 32 }
  }
  if (!ruler) {
    ruler = document.createElement("div")
    ruler.style.position = "fixed"
    ruler.style.left = "-9999px"
    ruler.style.top = "-9999px"
    ruler.style.visibility = "hidden"
    ruler.style.pointerEvents = "none"
    ruler.style.maxWidth = "320px"
    ruler.style.padding = "6px 12px"
    ruler.style.fontSize = "13px"
    ruler.style.fontWeight = "500"
    ruler.style.lineHeight = "1.25rem"
    ruler.style.whiteSpace = "pre-line"
    ruler.style.wordBreak = "break-word"
    ruler.className = "border border-line font-sans"
    document.body.appendChild(ruler)
  }
  ruler.textContent = content
  const rect = ruler.getBoundingClientRect()
  const width = Math.ceil(rect.width) || Math.min(Math.max(content.length * 7.5, 60), 320)
  const height = Math.ceil(rect.height) || 32
  return { width, height }
}

interface TooltipState {
  content: string
  shortcut?: string
  left: number
  top: number
  side: TooltipSide
  arrowStyle: React.CSSProperties
}

const TOOLTIP_GAP = 10
const TOOLTIP_SAFE_WIDTH = 320
const TOOLTIP_DELAY = 1000
/** A target wider than this anchors its tooltip at the pointer rather than at its centre. */
const WIDE_TARGET = 200

const normalizeText = (text: string) => text.replace(/\s+/g, " ").trim().toLowerCase()

/** True when any part of the element clips its own text (an ellipsis or a cut-off line). */
function clipsText(element: HTMLElement): boolean {
  const parts = [element, ...Array.from(element.querySelectorAll<HTMLElement>("*")).slice(0, 60)]
  return parts.some(
    (part) =>
      part.textContent?.trim() &&
      (part.scrollWidth > part.clientWidth + 1 || part.scrollHeight > part.clientHeight + 1) &&
      getComputedStyle(part).overflow !== "visible",
  )
}

/**
 * A tooltip that only repeats the text already shown in full tells nothing: it is shown only
 * when it adds something (a description, a shortcut) or when the text is cut off.
 */
export function tooltipRepeatsVisibleText(target: HTMLElement, content: string): boolean {
  if (target.dataset.ambyTooltipShortcut) return false
  const visible = normalizeText(target.innerText ?? target.textContent ?? "")
  if (!visible || visible !== normalizeText(content)) return false
  return !clipsText(target)
}

/**
 * One visual tooltip system for the application.
 *
 * Existing controls use native `title` attributes, including controls created
 * by Tiptap node views. This provider promotes them to `data-amby-tooltip`,
 * removes the browser tooltip, and renders the shared application tooltip.
 */
export function TooltipProvider() {
  const tooltipDelayMs = useSettingsStore((state) => state.prefs.tooltipDelayMs)
  const [tooltip, setTooltip] = React.useState<TooltipState | null>(null)
  const activeTargetRef = React.useRef<HTMLElement | null>(null)
  const pendingTargetRef = React.useRef<HTMLElement | null>(null)
  const showTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  const delayRef = React.useRef(tooltipDelayMs ?? TOOLTIP_DELAY)

  React.useEffect(() => {
    delayRef.current = tooltipDelayMs
  }, [tooltipDelayMs])

  React.useLayoutEffect(() => {
    let keyboardInteraction = true
    let pointerX: number | null = null
    // The rich editor draws its own document and watches it for changes. Taking the
    // `title` off a link it drew makes it draw the link again, title included, and with
    // several such links in a note this never ends. Only controls inside a node view
    // (marked as not editable) are outside the editor's document and safe to change.
    const drawnByEditor = (element: HTMLElement) => {
      const editor = element.closest(".ProseMirror")
      if (!editor) return false
      const control = element.closest('[contenteditable="false"]')
      return !(control && control !== editor && editor.contains(control))
    }

    const promoteTitle = (element: HTMLElement) => {
      const title = element.getAttribute("title")?.trim()
      if (!title || drawnByEditor(element)) return
      element.dataset.ambyTooltip = title
      element.removeAttribute("title")
      // A label this provider gave follows the title when the control changes its
      // meaning (lock / unlock); a label the control set itself is never touched.
      const ownLabel = element.dataset.ambyTooltipLabel === "true"
      if (
        (ownLabel || !element.hasAttribute("aria-label")) &&
        element.matches("button, input, select, textarea, [role=button]")
      ) {
        element.setAttribute("aria-label", title)
        element.dataset.ambyTooltipLabel = "true"
      }
    }

    const promoteTree = (root: ParentNode) => {
      if (root instanceof HTMLElement) promoteTitle(root)
      root.querySelectorAll?.<HTMLElement>("[title]").forEach(promoteTitle)
    }

    const show = (target: HTMLElement) => {
      const content = target.dataset.ambyTooltip
      if (!content || target.matches(":disabled")) return
      if (delayRef.current < 0) return
      if (tooltipRepeatsVisibleText(target, content)) return
      pendingTargetRef.current = target
      if (showTimerRef.current) clearTimeout(showTimerRef.current)
      showTimerRef.current = setTimeout(() => {
        if (pendingTargetRef.current !== target) return
        if (!target.isConnected) return

        activeTargetRef.current = target
        const rect = target.getBoundingClientRect()
        const shortcut = target.dataset.ambyTooltipShortcut
        const { width: tipW, height: tipH } = measureTooltip(
          shortcut ? `${content}  ${shortcut}` : content,
        )

        const explicitSide = (target.dataset.tooltipSide ??
          target.closest<HTMLElement>("[data-tooltip-side]")?.dataset.tooltipSide) as
          TooltipSide | undefined

        const isActivityButton = Boolean(
          target.closest(".amby-activity-button, [data-activity-button], [data-activity-bar]"),
        )
        const isTreeCount = Boolean(
          target.closest("[data-tree-reorder-target], [data-tree-item-id]"),
        )

        let side: TooltipSide
        if (explicitSide) {
          side = explicitSide
        } else if (isActivityButton) {
          side = rect.left < window.innerWidth / 2 ? "right" : "left"
        } else if (isTreeCount) {
          side =
            rect.right + TOOLTIP_GAP + TOOLTIP_SAFE_WIDTH <= window.innerWidth ? "right" : "left"
        } else {
          const hasSpaceBelow = rect.bottom + TOOLTIP_GAP + 60 <= window.innerHeight
          const hasSpaceAbove = rect.top - TOOLTIP_GAP >= 40
          if (!hasSpaceBelow && hasSpaceAbove) {
            side = "top"
          } else {
            side = "bottom"
          }
        }

        // A wide row (a menu item, a list row) keeps its tooltip next to the pointer, not in the
        // middle of the row far from the text.
        const targetCenterX =
          rect.width > WIDE_TARGET &&
          pointerX !== null &&
          pointerX >= rect.left &&
          pointerX <= rect.right
            ? pointerX
            : rect.left + rect.width / 2
        const targetCenterY = rect.top + rect.height / 2

        let left: number
        let top: number
        let arrowStyle: React.CSSProperties

        if (side === "bottom" || side === "top") {
          const minLeft = 12
          const maxLeft = Math.max(minLeft, window.innerWidth - 12 - tipW)
          const idealLeft = targetCenterX - tipW / 2
          left = Math.max(minLeft, Math.min(maxLeft, idealLeft))
          top = side === "bottom" ? rect.bottom + TOOLTIP_GAP : rect.top - TOOLTIP_GAP - tipH

          const arrowLeft = Math.max(10, Math.min(tipW - 10, targetCenterX - left))
          arrowStyle = {
            left: `${arrowLeft}px`,
            ...(side === "bottom" ? { top: "-4px" } : { bottom: "-4px" }),
          }
        } else {
          const minTop = 12
          const maxTop = Math.max(minTop, window.innerHeight - 12 - tipH)
          const idealTop = targetCenterY - tipH / 2
          top = Math.max(minTop, Math.min(maxTop, idealTop))
          left = side === "right" ? rect.right + TOOLTIP_GAP : rect.left - TOOLTIP_GAP - tipW

          const arrowTop = Math.max(10, Math.min(tipH - 10, targetCenterY - top))
          arrowStyle = {
            top: `${arrowTop}px`,
            ...(side === "right" ? { left: "-4px" } : { right: "-4px" }),
          }
        }

        setTooltip({
          content,
          shortcut,
          left,
          top,
          side,
          arrowStyle,
        })
      }, delayRef.current)
    }

    const hide = () => {
      activeTargetRef.current = null
      pendingTargetRef.current = null
      if (showTimerRef.current) clearTimeout(showTimerRef.current)
      showTimerRef.current = null
      setTooltip(null)
    }
    const hideActive = () => {
      activeTargetRef.current = null
      setTooltip(null)
    }

    const getTarget = (event: Event): HTMLElement | null => {
      const source = event.target
      return source instanceof Element ? source.closest<HTMLElement>("[data-amby-tooltip]") : null
    }

    const onPointerOver = (event: PointerEvent) => {
      pointerX = event.clientX
      const target = getTarget(event)
      if (target && target !== activeTargetRef.current) show(target)
    }

    const onPointerOut = (event: PointerEvent) => {
      const target = getTarget(event)
      const next =
        event.relatedTarget instanceof Element
          ? event.relatedTarget.closest<HTMLElement>("[data-amby-tooltip]")
          : null
      if (target && next !== target) {
        if (target === activeTargetRef.current) hideActive()
        if (target === pendingTargetRef.current) {
          pendingTargetRef.current = null
          if (showTimerRef.current) clearTimeout(showTimerRef.current)
          showTimerRef.current = null
        }
      }
    }

    const onFocusIn = (event: FocusEvent) => {
      if (!keyboardInteraction) return
      const target = getTarget(event)
      if (!target) return
      const focusedEl = event.target instanceof HTMLElement ? event.target : null
      try {
        if (
          focusedEl &&
          (focusedEl.matches(":focus-visible") || target.matches(":focus-visible"))
        ) {
          pointerX = null
          show(target)
        }
      } catch {
        // :focus-visible might throw or be unsupported in test DOM environments
      }
    }
    const onFocusOut = () => hide()
    const onPointerDown = () => {
      keyboardInteraction = false
      hide()
    }
    const onKeyDown = () => {
      keyboardInteraction = true
      hide()
    }
    const dismissWhenHidden = () => {
      if (document.visibilityState !== "visible") hide()
    }
    const reposition = () => {
      if (activeTargetRef.current) show(activeTargetRef.current)
    }

    promoteTree(document)
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        if (record.type === "attributes" && record.target instanceof HTMLElement)
          promoteTitle(record.target)
        for (const node of record.addedNodes) {
          if (node instanceof HTMLElement) promoteTree(node)
        }
        for (const node of record.removedNodes) {
          if (
            node instanceof HTMLElement &&
            activeTargetRef.current &&
            (node === activeTargetRef.current || node.contains(activeTargetRef.current))
          ) {
            hide()
          }
        }
      }
    })
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["title"],
    })
    document.addEventListener("pointerover", onPointerOver)
    document.addEventListener("pointerout", onPointerOut)
    document.addEventListener("pointerdown", onPointerDown, true)
    document.addEventListener("focusin", onFocusIn)
    document.addEventListener("focusout", onFocusOut)
    document.addEventListener("keydown", onKeyDown, true)
    document.addEventListener("visibilitychange", dismissWhenHidden)
    document.addEventListener("mouseleave", hide)
    window.addEventListener("blur", hide)
    window.addEventListener("resize", reposition)
    window.addEventListener("scroll", hide, true)

    return () => {
      observer.disconnect()
      document.removeEventListener("pointerover", onPointerOver)
      document.removeEventListener("pointerout", onPointerOut)
      document.removeEventListener("pointerdown", onPointerDown, true)
      document.removeEventListener("focusin", onFocusIn)
      document.removeEventListener("focusout", onFocusOut)
      document.removeEventListener("keydown", onKeyDown, true)
      document.removeEventListener("visibilitychange", dismissWhenHidden)
      document.removeEventListener("mouseleave", hide)
      window.removeEventListener("blur", hide)
      window.removeEventListener("resize", reposition)
      window.removeEventListener("scroll", hide, true)
    }
  }, [])

  return (
    <AnimatePresence>
      {tooltip && (
        <motion.div
          key={`${tooltip.content}:${tooltip.left}:${tooltip.top}`}
          role="tooltip"
          className="pointer-events-none fixed z-tooltip max-w-[320px] wrap-break-word whitespace-pre-line rounded-lg border border-line bg-surface-overlay px-3 py-1.5 text-[13px] font-medium text-fg shadow-4"
          initial={{
            opacity: 0,
            y: tooltip.side === "bottom" ? -4 : tooltip.side === "top" ? 4 : 0,
            x: tooltip.side === "right" ? -4 : tooltip.side === "left" ? 4 : 0,
          }}
          animate={{
            opacity: 1,
            y: 0,
            x: 0,
          }}
          exit={{
            opacity: 0,
            y: tooltip.side === "bottom" ? -4 : tooltip.side === "top" ? 4 : 0,
            x: tooltip.side === "right" ? -4 : tooltip.side === "left" ? 4 : 0,
          }}
          transition={motionTransitions.enter}
          style={{ left: tooltip.left, top: tooltip.top }}
        >
          <span
            className={cn(
              "absolute size-2 rotate-45 border-line bg-surface-overlay",
              tooltip.side === "right" && "border-b border-l -translate-y-1/2",
              tooltip.side === "left" && "border-r border-t -translate-y-1/2",
              tooltip.side === "bottom" && "border-l border-t -translate-x-1/2",
              tooltip.side === "top" && "border-r border-b -translate-x-1/2",
            )}
            style={tooltip.arrowStyle}
          />
          {tooltip.content.split("\n")[0]}
          {tooltip.shortcut && <Kbd className="ml-2">{tooltip.shortcut}</Kbd>}
          {tooltip.content.includes("\n") && (
            <span className="mt-0.5 block text-[11px] font-normal text-fg-muted">
              {tooltip.content.slice(tooltip.content.indexOf("\n") + 1)}
            </span>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  )
}
