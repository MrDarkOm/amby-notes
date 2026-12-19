import type * as React from "react"
import { findPanelDef } from "../panel-definitions"
import type { ActivityButton, PanelId, PanelRenderProps, Side } from "../panel-registry"

export interface MobilePanels {
  leftButtons: ActivityButton[]
  rightButtons: ActivityButton[]
  rightPanelEnabled: boolean
  activeBySide: Record<Side, PanelId | null>
  setActiveBySide: React.Dispatch<React.SetStateAction<Record<Side, PanelId | null>>>
  moveButtonToSide: (id: string, side: Side) => void
  panelRenderProps: PanelRenderProps
  openGraphTab: () => void
}

export function sectionsFor(panels: MobilePanels, side: Side) {
  if (side === "right" && !panels.rightPanelEnabled) return []
  return (side === "left" ? panels.leftButtons : panels.rightButtons).flatMap((button) => {
    const def = findPanelDef(button.defId)
    return !button.hidden && def && def.id !== "ai" && def.id !== "creativeTree" ? [def] : []
  })
}
