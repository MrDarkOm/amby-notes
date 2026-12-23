import { useContext, type ReactNode } from "react"
import { PluginScopeContext } from "./plugin-portals"

export function PluginScopeProvider({
  pluginId,
  children,
}: {
  pluginId: string
  children: ReactNode
}) {
  return <PluginScopeContext.Provider value={pluginId}>{children}</PluginScopeContext.Provider>
}

export function PluginRoot({ pluginId, children }: { pluginId: string; children: ReactNode }) {
  const parentId = useContext(PluginScopeContext)
  if (parentId === pluginId) return children

  return (
    <PluginScopeProvider pluginId={pluginId}>
      <div data-amby-plugin={pluginId} data-amby-plugin-root="">
        {children}
      </div>
    </PluginScopeProvider>
  )
}
