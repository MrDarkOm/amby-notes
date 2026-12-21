import * as React from "react"
import { NotePagesSlotContext } from "./note-pages-context"
import {
  WorkspaceSurfacePortalContext,
  type WorkspaceSurfacePortal,
} from "./workspace-surface-context"

/**
 * The editor-tree contexts that plugin UI used to see while it rendered inside `DocumentBody`:
 * the workspace surface that edge-docked overlays attach to (`DocumentEditor`) and the title-row
 * slot of the note pages switch (`DocumentBody`).
 *
 * Plugin UI (frame, trail, bridges) now renders in the plugin `NoteProvider` branch, which is
 * outside those providers, so the site that owns the entry reads the values and re-provides them
 * inside the entry (`HostSurfaceContexts`).
 */
export interface HostSurfaceContextValues {
  surfacePortal: WorkspaceSurfacePortal | null
  notePagesSlot: HTMLElement | null
}

// eslint-disable-next-line react-refresh/only-export-components
export function useHostSurfaceContexts(): HostSurfaceContextValues {
  return {
    surfacePortal: React.useContext(WorkspaceSurfacePortalContext),
    notePagesSlot: React.useContext(NotePagesSlotContext),
  }
}

export function HostSurfaceContexts({
  values,
  children,
}: {
  values: HostSurfaceContextValues
  children: React.ReactNode
}) {
  return (
    <WorkspaceSurfacePortalContext.Provider value={values.surfacePortal}>
      <NotePagesSlotContext.Provider value={values.notePagesSlot}>
        {children}
      </NotePagesSlotContext.Provider>
    </WorkspaceSurfacePortalContext.Provider>
  )
}
