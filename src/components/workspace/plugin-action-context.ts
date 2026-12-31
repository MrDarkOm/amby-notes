import * as React from "react"
import { create } from "zustand"
import type { EmptyTabActionContext } from "@/lib/modules/host"

/** What an action of a plugin may do in the workspace, for menus outside the panes. */
export const usePluginActionContextStore = create<{ context: EmptyTabActionContext | null }>(
  () => ({ context: null }),
)

/** The workspace lends its panels and tabs to the plugin actions of the Create menu. */
export function usePublishPluginActionContext(context: EmptyTabActionContext): void {
  React.useEffect(() => {
    usePluginActionContextStore.setState({ context })
    return () => usePluginActionContextStore.setState({ context: null })
  }, [context])
}
