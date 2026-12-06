import { create } from "zustand"

/**
 * Where the creative workshop is reached: its own panel in the dock, or a button in the file
 * panel's header that swaps the panel to the workshop. Never a section of the file tree.
 */
export type WorkshopPlacement = "dock" | "button"

export const WORKSHOP_PLACEMENT_KEY = "amby:workshop-placement"

const DEFAULT_PLACEMENT: WorkshopPlacement = "button"

function readPlacement(): WorkshopPlacement {
  try {
    return localStorage.getItem(WORKSHOP_PLACEMENT_KEY) === "dock" ? "dock" : DEFAULT_PLACEMENT
  } catch {
    return DEFAULT_PLACEMENT
  }
}

interface WorkshopPlacementState {
  placement: WorkshopPlacement
  setPlacement: (placement: WorkshopPlacement) => void
}

/**
 * A preference of this device, like the file panel's arrangement. It is read at once (the dock
 * layout is sanitized at startup by it), so it lives in local storage rather than in the vault.
 */
export const useWorkshopPlacementStore = create<WorkshopPlacementState>((set) => ({
  placement: readPlacement(),
  setPlacement: (placement) => {
    try {
      localStorage.setItem(WORKSHOP_PLACEMENT_KEY, placement)
    } catch {
      // The choice is a convenience of this device only.
    }
    set({ placement })
  },
}))

/** The workshop's side panel (its lists); the dock has its button only in the dock placement. */
export const WORKSHOP_TREE_PANEL_ID = "creativeTree"

/** The workshop's desk button: an action, always in the dock while the module is on. */
export const WORKSHOP_DESK_BUTTON_ID = "creative"

/** Whether the dock shows the button `defId`: the tree panel's only where it is placed in the dock. */
export const dockShowsButton = (defId: string, placement: WorkshopPlacement): boolean =>
  defId !== WORKSHOP_TREE_PANEL_ID || placement === "dock"

/** The placement now, for code outside React. */
export const workshopPlacement = (): WorkshopPlacement =>
  useWorkshopPlacementStore.getState().placement

// The settings window has a store of its own on the same storage: a change made there reaches
// this window's copy through the storage event.
if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.key !== WORKSHOP_PLACEMENT_KEY) return
    useWorkshopPlacementStore.setState({ placement: readPlacement() })
  })
}
