import * as React from "react"

const HIDE_DELTA_PX = 8
const HIDE_MIN_SCROLL_PX = 24
const SHOW_DELTA_PX = 8
const NEAR_TOP_PX = 16

export interface UseIslandVisibilityOptions {
  /** Keep islands visible (e.g. when a sheet or keyboard is open). */
  disabled?: boolean
  /** Called when scroll transitions islands from visible to hidden. */
  onHide?: () => void
}

export interface IslandVisibility {
  hidden: boolean
  onScrollPosition: (scrollTop: number) => void
  onUserInput: () => void
  show: () => void
  /** For a new document: forget the tracked offset. */
  reset: () => void
  /** For the same document: like `reset`, but keep the tracked offset. */
  resume: () => void
}

/**
 * Scroll-driven visibility for mobile header + bottom islands.
 * Hides after scrolling down > 8 px past 24 px; reveals after scrolling up > 8 px or near the top.
 */
export function useIslandVisibility(options: UseIslandVisibilityOptions = {}): IslandVisibility {
  const { disabled = false, onHide } = options
  const [hidden, setHidden] = React.useState(false)
  const hiddenRef = React.useRef(false)
  const restoring = React.useRef(false)
  const anchorRef = React.useRef(0)
  // The actual offset. The anchor is a turning point and can differ from it.
  const positionRef = React.useRef(0)
  const disabledRef = React.useRef(disabled)
  const onHideRef = React.useRef(onHide)

  disabledRef.current = disabled
  onHideRef.current = onHide

  React.useEffect(() => {
    if (disabled && hiddenRef.current) {
      hiddenRef.current = false
      setHidden(false)
    }
  }, [disabled])

  const show = React.useCallback(() => {
    if (hiddenRef.current) {
      hiddenRef.current = false
      setHidden(false)
    }
  }, [])

  const onUserInput = React.useCallback(() => {
    restoring.current = false
  }, [])

  const resume = React.useCallback(() => {
    // A cold start or a resize can scroll several times while the document lays out.
    // Track that offset, but only a user gesture can start hiding the controls.
    restoring.current = true
    anchorRef.current = positionRef.current
    show()
  }, [show])

  const reset = React.useCallback(() => {
    positionRef.current = 0
    resume()
  }, [resume])

  const onScrollPosition = React.useCallback((scrollTop: number) => {
    const cur = Math.max(0, scrollTop)
    positionRef.current = cur
    if (disabledRef.current || restoring.current) {
      anchorRef.current = cur
      return
    }
    // Measure from the turning point. A slow drag can move only a pixel per frame,
    // and capture and editor listeners may both report the same position.
    if (hiddenRef.current) {
      anchorRef.current = Math.max(anchorRef.current, cur)
      if (cur <= NEAR_TOP_PX || anchorRef.current - cur > SHOW_DELTA_PX) {
        anchorRef.current = cur
        hiddenRef.current = false
        setHidden(false)
      }
      return
    }

    anchorRef.current = Math.max(HIDE_MIN_SCROLL_PX, Math.min(anchorRef.current, cur))
    if (cur - anchorRef.current > HIDE_DELTA_PX) {
      anchorRef.current = cur
      hiddenRef.current = true
      setHidden(true)
      onHideRef.current?.()
    }
  }, [])

  return { hidden, onScrollPosition, onUserInput, show, reset, resume }
}
