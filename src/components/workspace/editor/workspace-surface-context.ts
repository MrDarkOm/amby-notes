import * as React from "react"

export interface WorkspaceSurfacePortal {
  /** The `.amby-workspace-surface` panel element that edge-docked overlays attach to. */
  surfaceElement: HTMLDivElement | null
  /** Whether the database layer inside this surface is currently active and visible. */
  isDatabaseLayerActive: boolean
  /** Current workspace focus mode state, shared with embedded peek headers. */
  isFocusMode: boolean
  /** Toggles workspace focus mode from embedded peek headers. */
  onToggleFocusMode?: () => void
}

export const WorkspaceSurfacePortalContext = React.createContext<WorkspaceSurfacePortal | null>(
  null,
)
