import { useOpenPanelRequests } from "../panel-navigation"
import type { ActivityButton, Side } from "../panel-registry"

/**
 * The workspace makes a requested panel the active one of its side; on the phone it is seen only once
 * that side is opened.
 */
export function useMobilePanelRequests(
  buttons: ActivityButton[],
  openSide: (side: Side) => void,
): void {
  useOpenPanelRequests((panelId) => {
    const button = buttons.find((candidate) => candidate.defId === panelId)
    if (button) openSide(button.side)
  })
}
