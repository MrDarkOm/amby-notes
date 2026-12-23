import * as React from "react"
import { useBackgroundLoadsStore, type ShownLoad } from "@/lib/notices/use-background-loads-store"

/** Loads shorter than this are not worth a word. */
const SHOW_AFTER_MS = 400
/** Once seen, it stays long enough to be read. */
const SHOW_AT_LEAST_MS = 800

/** The load to name now, or null: late to appear, never a flash. */
export function useShownBackgroundLoad(): ShownLoad | null {
  const current = useBackgroundLoadsStore(
    (state) => state.opening?.stage ?? state.loads[0]?.kind ?? null,
  )
  const [shown, setShown] = React.useState<ShownLoad | null>(null)
  const shownAt = React.useRef(0)
  const visible = shown !== null
  React.useEffect(() => {
    if (current && visible) {
      setShown(current)
      return
    }
    if (!current && !visible) return
    const wait = current ? SHOW_AFTER_MS : shownAt.current + SHOW_AT_LEAST_MS - Date.now()
    const timer = window.setTimeout(
      () => {
        if (current) shownAt.current = Date.now()
        setShown(current)
      },
      Math.max(0, wait),
    )
    return () => window.clearTimeout(timer)
  }, [current, visible])
  return shown
}
