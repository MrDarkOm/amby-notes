import * as React from "react"

import type { Side } from "../panel-registry"
import { useSettingsStore } from "../use-settings-store"
import { usePanelSectionsStore } from "./panel-sections-store"

/** The side of the window a panel is docked on; `PanelHost` provides it. */
export const PanelSideContext = React.createContext<Side>("left")

/**
 * Whether the file panel docked on `side` shows the workspace at its foot. On the left it always
 * does. On the right the panel's settings decide; until they do, it is shown unless the pinned
 * workspace already closes the left side.
 */
export function useFilesWorkspaceShown(side: Side): boolean {
  const pinned = useSettingsStore((state) => state.prefs.pinWorkspace)
  const chosen = usePanelSectionsStore((state) => state.workspace)
  return side === "left" || (chosen ?? !pinned)
}
