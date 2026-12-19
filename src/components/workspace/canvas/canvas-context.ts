import * as React from "react"

export interface CanvasCtxValue {
  vault: string | null
  onOpenNote?: (file: string) => void
  updateNodeData: (id: string, patch: Record<string, unknown>) => void
  setEdgeLabel?: (id: string, label: string) => void
  toggleGroupCollapse?: (groupId: string) => void
  isLocked?: boolean
  connectorMode?: boolean
}

export const CanvasCtx = React.createContext<CanvasCtxValue>({
  vault: null,
  updateNodeData: () => {},
  setEdgeLabel: () => {},
  toggleGroupCollapse: () => {},
  isLocked: false,
  connectorMode: false,
})

export const useCanvasCtx = () => React.useContext(CanvasCtx)

/** Quantized zoom level (<= 1, capped at 1 when zoomed in) so panning never re-renders nodes/edges. */
export const CanvasZoomCtx = React.createContext<number>(1)

export const useCanvasZoom = () => React.useContext(CanvasZoomCtx)
