import { createContext, useContext, useLayoutEffect, useState } from "react"

export const PluginScopeContext = createContext<string | null>(null)
const portals = new Map<string, { element: HTMLDivElement; consumers: number }>()

export function removePluginPortal(pluginId: string): void {
  portals.get(pluginId)?.element.remove()
  portals.delete(pluginId)
}

/** A null target inside a plugin scope means it has not mounted yet. */
export function useScopedPortalTarget(): HTMLDivElement | null | undefined
export function useScopedPortalTarget(
  container: Element | DocumentFragment | null | undefined,
): Element | DocumentFragment | null | undefined
export function useScopedPortalTarget(container?: Element | DocumentFragment | null) {
  const pluginId = useContext(PluginScopeContext)
  const [target, setTarget] = useState<{ pluginId: string; element: HTMLDivElement } | null>(null)

  useLayoutEffect(() => {
    if (!pluginId) return
    let portal = portals.get(pluginId)
    if (!portal) {
      const element = document.createElement("div")
      element.dataset.ambyPlugin = pluginId
      element.dataset.ambyPluginPortal = ""
      document.body.append(element)
      portal = { element, consumers: 0 }
      portals.set(pluginId, portal)
    }
    portal.consumers++
    setTarget({ pluginId, element: portal.element })
    return () => {
      if (--portal.consumers === 0 && portals.get(pluginId) === portal) removePluginPortal(pluginId)
    }
  }, [pluginId])

  if (!pluginId) return container === null ? undefined : container
  return target?.pluginId === pluginId && target.element.isConnected ? target.element : null
}

/** Use this target for a plugin's own ReactDOM portals. */
export function usePluginPortalContainer(): HTMLElement | null {
  return useScopedPortalTarget() ?? null
}
