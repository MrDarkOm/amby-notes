import * as React from "react"

/** How the card opens a vault; the phone layout provides it to the drawer. */
export const MobileVaultActionsContext = React.createContext<{
  loadVault: (path: string) => Promise<void>
  onOpenVault: () => Promise<void>
}>({ loadVault: async () => {}, onOpenVault: async () => {} })
