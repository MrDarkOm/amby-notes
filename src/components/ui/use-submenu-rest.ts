import * as React from "react"

/** Radix keeps a submenu open for 300 ms after the pointer leaves its item towards the submenu. */
const GRACE_MS = 320
const ITEM = "[role^='menuitem']"

/**
 * Lets the item under a resting pointer take over from an open submenu. Radix ignores the items the
 * pointer crosses on its way to a submenu and looks again only when the pointer moves, so a pointer
 * that stopped on another item left the old submenu open. This repeats the last move once the time
 * for reaching the submenu is over. Spread the result on the content of a menu.
 */
export function useSubmenuRest<T extends HTMLElement>({
  onPointerMove,
  onPointerLeave,
}: {
  onPointerMove?: React.PointerEventHandler<T>
  onPointerLeave?: React.PointerEventHandler<T>
}) {
  const timer = React.useRef<number | undefined>(undefined)
  const point = React.useRef({ x: 0, y: 0 })

  const stop = React.useCallback(() => {
    window.clearTimeout(timer.current)
    timer.current = undefined
  }, [])
  React.useEffect(() => stop, [stop])

  return {
    onPointerMove: (event: React.PointerEvent<T>) => {
      onPointerMove?.(event)
      if (event.pointerType !== "mouse") return
      const content = event.currentTarget
      const target = event.target as Element
      const open = content.querySelector(`${ITEM}[aria-haspopup='menu'][data-state='open']`)
      // Moves inside the submenu arrive here too, through its portal.
      if (!open || !content.contains(target) || open.contains(target)) {
        stop()
        return
      }
      point.current = { x: event.clientX, y: event.clientY }
      if (timer.current !== undefined) return
      timer.current = window.setTimeout(() => {
        timer.current = undefined
        const { x, y } = point.current
        const item = document.elementFromPoint(x, y)?.closest(ITEM)
        if (!item || !content.contains(item) || !open.isConnected || item === open) return
        if (open.getAttribute("data-state") !== "open") return
        item.dispatchEvent(
          new PointerEvent("pointermove", {
            bubbles: true,
            cancelable: true,
            pointerType: "mouse",
            clientX: x,
            clientY: y,
          }),
        )
      }, GRACE_MS)
    },
    onPointerLeave: (event: React.PointerEvent<T>) => {
      onPointerLeave?.(event)
      stop()
    },
  }
}
