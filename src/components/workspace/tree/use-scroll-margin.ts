import * as React from "react"

/** How long the tree waits for its surroundings to stop resizing before it re-reads its offset. */
const SETTLE_MS = 80

/**
 * How far below the top of `scroller`'s content the element `anchorRef` starts, for the
 * virtualizer's `scrollMargin` when a list is one part of a longer scrolling column.
 *
 * Read at once when the scroller appears, then again after the content around the list resizes
 * (a section above folds, a heading appears). While something above animates, the re-read waits
 * for it to settle: the rows are positioned from the list's own top, so a stale margin only
 * changes which rows are mounted, and the overscan covers that meanwhile.
 */
export function useScrollMargin(
  scroller: HTMLElement | null,
  anchorRef: React.RefObject<HTMLElement | null>,
): number {
  const [margin, setMargin] = React.useState(0)

  React.useLayoutEffect(() => {
    const anchor = anchorRef.current
    if (!scroller || !anchor) {
      setMargin(0)
      return
    }
    const measure = () => {
      // A hidden scroller has no layout: every rectangle in it reads as 0, which is no offset at
      // all. The last one stays until it shows again and its size is reported.
      if (scroller.clientHeight === 0) return
      const offset =
        anchor.getBoundingClientRect().top -
        scroller.getBoundingClientRect().top +
        scroller.scrollTop
      setMargin((current) => {
        const next = Math.max(0, Math.round(offset))
        return next === current ? current : next
      })
    }
    measure()

    let timer: number | undefined
    const settle = () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(measure, SETTLE_MS)
    }
    const observer = new ResizeObserver(settle)
    const watched = new Set<Element>()
    const watchChildren = () => {
      for (const child of Array.from(scroller.children)) {
        if (watched.has(child)) continue
        watched.add(child)
        observer.observe(child)
      }
      for (const child of Array.from(watched)) {
        if (child.parentElement === scroller) continue
        watched.delete(child)
        observer.unobserve(child)
      }
    }
    watchChildren()
    observer.observe(scroller)
    // Sections come and go, or change places: their sizes are watched again and the offset re-read.
    const mutations = new MutationObserver(() => {
      watchChildren()
      settle()
    })
    mutations.observe(scroller, { childList: true })
    return () => {
      window.clearTimeout(timer)
      observer.disconnect()
      mutations.disconnect()
    }
  }, [scroller, anchorRef])

  return scroller ? margin : 0
}
