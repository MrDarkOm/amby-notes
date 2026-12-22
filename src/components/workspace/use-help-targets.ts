import * as React from "react"
import { HELP_TARGETS, type HelpTarget } from "./help-targets"
import { visibleHelpRect, type HelpRect } from "./help-overlay-layout"
import { useTabsStore } from "./use-tabs-store"

export interface VisibleHelpTarget extends HelpTarget {
  rect: HelpRect
}

interface HelpMeasure {
  width: number
  height: number
  targets: VisibleHelpTarget[]
}

function sameMeasure(a: HelpMeasure, b: HelpMeasure): boolean {
  return (
    a.width === b.width &&
    a.height === b.height &&
    a.targets.length === b.targets.length &&
    a.targets.every((target, index) => {
      const other = b.targets[index]
      return (
        target.id === other.id &&
        target.rect.left === other.rect.left &&
        target.rect.top === other.rect.top &&
        target.rect.width === other.rect.width &&
        target.rect.height === other.rect.height
      )
    })
  )
}

export function useHelpTargets(open: boolean) {
  const activePaneId = useTabsStore((state) => state.activePaneId)
  const [state, setState] = React.useState({
    width: 0,
    height: 0,
    targets: [] as VisibleHelpTarget[],
  })

  React.useLayoutEffect(() => {
    if (!open) return
    let frame = 0
    // Help places its cards again after every measurement that is published. The measurements of
    // opening, settling, resizing and scrolling are always published; one for a change of the page
    // only when a target appeared, left or moved.
    let publish = true
    let published: HelpMeasure | undefined
    const measure = () => {
      const width = window.innerWidth
      const height = window.innerHeight
      const pane = Array.from(document.querySelectorAll<HTMLElement>("[data-pane-id]")).find(
        (element) => element.dataset.paneId === activePaneId,
      )
      const targets: VisibleHelpTarget[] = []
      for (const definition of HELP_TARGETS) {
        let found = false
        for (const selector of definition.selectors) {
          const root = (definition.page || definition.preferPane) && pane ? pane : document
          const scoped =
            root instanceof Element && root.matches(selector)
              ? [root]
              : Array.from(root.querySelectorAll(selector))
          const candidates =
            definition.preferPane && root !== document
              ? [...scoped, ...document.querySelectorAll(selector)]
              : scoped
          for (const element of candidates) {
            if (element.closest("[data-help-screen]")) continue
            const rect = visibleHelpRect(element, width, height)
            if (!rect) continue
            targets.push({ ...definition, rect })
            found = true
            break
          }
          if (found) break
        }
      }
      const next = { width, height, targets }
      // Not asking React at all: a state updater that returns the old state can still render once.
      if (!publish && published && sameMeasure(published, next)) return
      publish = false
      published = next
      setState(next)
    }
    const request = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(measure)
    }
    const schedule = () => {
      publish = true
      request()
    }
    measure()
    const observer = new ResizeObserver(schedule)
    observer.observe(document.documentElement)
    for (const element of document.querySelectorAll("[data-help-area], [data-panel-side]"))
      observer.observe(element)
    window.addEventListener("resize", schedule)
    window.addEventListener("scroll", schedule, true)
    // The page behind Help can still be arriving (a note that is being opened, chrome that fades
    // in): measure again when it changes. What Help draws itself is not such a change.
    const changes = new MutationObserver((records) => {
      const outside = records.some((record) => {
        const node = record.target instanceof Element ? record.target : record.target.parentElement
        return !node?.closest("[data-help-screen]")
      })
      if (outside) request()
    })
    changes.observe(document.body, {
      subtree: true,
      childList: true,
      attributeFilter: ["class", "style", "hidden"],
    })
    // Finish measuring dock/sidebar motion that may still be settling as Help opens.
    const settle = window.setTimeout(schedule, 350)
    return () => {
      cancelAnimationFrame(frame)
      clearTimeout(settle)
      observer.disconnect()
      changes.disconnect()
      window.removeEventListener("resize", schedule)
      window.removeEventListener("scroll", schedule, true)
    }
  }, [open, activePaneId])

  return state
}
