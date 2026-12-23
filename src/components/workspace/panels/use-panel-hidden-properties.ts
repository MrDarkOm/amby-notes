import * as React from "react"

const STORAGE_PREFIX = "amby-info-panel-hidden-props:"

function readHiddenIds(scopeKey: string | null): Set<string> {
  if (!scopeKey) return new Set()
  try {
    const raw = window.localStorage.getItem(`${STORAGE_PREFIX}${scopeKey}`)
    if (!raw) return new Set()
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return new Set()
    return new Set(parsed.filter((item): item is string => typeof item === "string"))
  } catch {
    return new Set()
  }
}

function writeHiddenIds(scopeKey: string, next: Set<string>) {
  try {
    if (next.size === 0) {
      window.localStorage.removeItem(`${STORAGE_PREFIX}${scopeKey}`)
    } else {
      window.localStorage.setItem(`${STORAGE_PREFIX}${scopeKey}`, JSON.stringify([...next]))
    }
  } catch {
    // Ignore storage quota or private-mode errors.
  }
}

/** Tracks database property IDs hidden only inside the InfoPanel (does not affect database views). */
export function usePanelHiddenProperties(scopeKey: string | null) {
  const [hiddenIds, setHiddenIds] = React.useState<Set<string>>(() => readHiddenIds(scopeKey))

  React.useEffect(() => {
    setHiddenIds(readHiddenIds(scopeKey))
  }, [scopeKey])

  const hideProperty = React.useCallback(
    (propertyId: string) => {
      if (!scopeKey) return
      setHiddenIds((current) => {
        if (current.has(propertyId)) return current
        const next = new Set(current)
        next.add(propertyId)
        writeHiddenIds(scopeKey, next)
        return next
      })
    },
    [scopeKey],
  )

  const showProperty = React.useCallback(
    (propertyId: string) => {
      if (!scopeKey) return
      setHiddenIds((current) => {
        if (!current.has(propertyId)) return current
        const next = new Set(current)
        next.delete(propertyId)
        writeHiddenIds(scopeKey, next)
        return next
      })
    },
    [scopeKey],
  )

  return { hiddenIds, hideProperty, showProperty }
}

/** Observes a panel root element's width so property menus align cleanly with the panel edges. */
export function usePanelMenuWidth(panelRef: React.RefObject<HTMLDivElement | null>): number | null {
  const [width, setWidth] = React.useState<number | null>(null)

  React.useLayoutEffect(() => {
    const el = panelRef.current
    if (!el) return
    const update = () => {
      const next = Math.round(el.getBoundingClientRect().width)
      if (next > 0) setWidth(next)
    }
    update()
    if (typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [panelRef])

  return width
}
