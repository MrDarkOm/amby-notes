import * as React from "react"

interface ResizePreview {
  axis: "x" | "y"
  preview: (position: number) => void
  restore: () => void
  commit: (position: number) => void
}

/** Paint the latest pointer position once per frame. Only a completed drag changes saved state. */
export function useResizePreview() {
  const cancelRef = React.useRef<(() => void) | null>(null)
  const [resizing, setResizing] = React.useState(false)
  React.useEffect(() => () => cancelRef.current?.(), [])

  const begin = React.useCallback((event: React.PointerEvent, drag: ResizePreview) => {
    if (event.button !== 0 || cancelRef.current) return
    event.preventDefault()
    event.stopPropagation()
    const { pointerId } = event
    const position = (e: React.PointerEvent | PointerEvent) =>
      drag.axis === "x" ? e.clientX : e.clientY
    const start = position(event)
    let latest = start
    let painted = start
    let frame = 0
    const body = document.body.style
    const { cursor, userSelect } = body
    body.cursor = drag.axis === "x" ? "col-resize" : "row-resize"
    body.userSelect = "none"
    setResizing(true)

    function move(e: PointerEvent) {
      if (e.pointerId !== pointerId) return
      latest = position(e)
      if (frame || latest === painted) return
      frame = requestAnimationFrame(() => {
        frame = 0
        if (latest === painted) return
        painted = latest
        drag.preview(latest)
      })
    }
    function stop() {
      if (frame) cancelAnimationFrame(frame)
      window.removeEventListener("pointermove", move)
      window.removeEventListener("pointerup", up)
      window.removeEventListener("pointercancel", cancel)
      window.removeEventListener("blur", stop)
      cancelRef.current = null
      body.cursor = cursor
      body.userSelect = userSelect
      drag.restore()
      setResizing(false)
    }
    function cancel(e: PointerEvent) {
      if (e.pointerId === pointerId) stop()
    }
    function up(e: PointerEvent) {
      if (e.pointerId !== pointerId) return
      stop()
      if (position(e) !== start) drag.commit(position(e))
    }
    cancelRef.current = stop
    window.addEventListener("pointermove", move)
    window.addEventListener("pointerup", up)
    window.addEventListener("pointercancel", cancel)
    window.addEventListener("blur", stop)
  }, [])
  return { begin, resizing }
}
