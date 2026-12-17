"use client"

import * as React from "react"
import { useTranslation } from "react-i18next"
import {
  BaseEdge,
  EdgeLabelRenderer,
  getBezierPath,
  getSmoothStepPath,
  getStraightPath,
  type EdgeProps,
} from "@xyflow/react"
import type { CanvasEdgeArrowStyle, CanvasEdgeData } from "@/lib/canvas-format"
import { useCanvasCtx, useCanvasZoom } from "./canvas-context"
import { isEnterKey } from "@/lib/keyboard"

function renderMarkerShape(arrowStyle: CanvasEdgeArrowStyle, color: string) {
  switch (arrowStyle) {
    case "triangle-outline":
      return (
        <polygon
          points="1.5,1.5 10.5,6 1.5,10.5"
          fill="var(--color-editor-bg)"
          stroke={color}
          strokeWidth="1.5"
          strokeLinejoin="round"
        />
      )
    case "chevron":
      return (
        <polyline
          points="2,1.5 10,6 2,10.5"
          fill="none"
          stroke={color}
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )
    case "diamond":
      return <polygon points="6,1.2 11,6 6,10.8 1,6" fill={color} />
    case "diamond-outline":
      return (
        <polygon
          points="6,1.5 10.5,6 6,10.5 1.5,6"
          fill="var(--color-editor-bg)"
          stroke={color}
          strokeWidth="1.5"
          strokeLinejoin="round"
        />
      )
    case "circle":
      return <circle cx="6" cy="6" r="4" fill={color} />
    case "circle-outline":
      return (
        <circle
          cx="6"
          cy="6"
          r="3.8"
          fill="var(--color-editor-bg)"
          stroke={color}
          strokeWidth="1.5"
        />
      )
    case "bar":
      return (
        <line
          x1="9"
          y1="1.5"
          x2="9"
          y2="10.5"
          stroke={color}
          strokeWidth="1.8"
          strokeLinecap="round"
        />
      )
    default:
      return <polygon points="1,1.5 11,6 1,10.5" fill={color} />
  }
}

export const CanvasEdge = React.memo(function CanvasEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  markerEnd,
  markerStart,
  style,
  data,
  selected,
}: EdgeProps) {
  const { t } = useTranslation()
  const d = (data ?? {}) as CanvasEdgeData
  const { setEdgeLabel } = useCanvasCtx()
  const [editing, setEditing] = React.useState(false)
  const [tempLabel, setTempLabel] = React.useState(d.label ?? "")

  React.useEffect(() => {
    setTempLabel(d.label ?? "")
  }, [d.label])

  const pathStyle = d.pathStyle ?? "bezier"
  const lineStyle = d.lineStyle ?? "solid"
  const arrowStyle = d.arrowStyle ?? "triangle"
  const zoom = useCanvasZoom()
  const invScale = zoom < 1 ? Math.min(2.6, 1 / Math.max(0.25, zoom)) : 1

  const [edgePath, labelX, labelY] =
    pathStyle === "straight"
      ? getStraightPath({ sourceX, sourceY, targetX, targetY })
      : pathStyle === "step"
        ? getSmoothStepPath({
            sourceX,
            sourceY,
            targetX,
            targetY,
            sourcePosition,
            targetPosition,
            borderRadius: 0,
          })
        : pathStyle === "smoothstep"
          ? getSmoothStepPath({
              sourceX,
              sourceY,
              targetX,
              targetY,
              sourcePosition,
              targetPosition,
              borderRadius: 8,
            })
          : getBezierPath({
              sourceX,
              sourceY,
              targetX,
              targetY,
              sourcePosition,
              targetPosition,
            })

  const strokeDasharray =
    lineStyle === "dotted"
      ? `${2 * invScale} ${6 * invScale}`
      : lineStyle === "dashed"
        ? `${6 * invScale} ${5 * invScale}`
        : lineStyle === "long-dashed"
          ? `${12 * invScale} ${6 * invScale}`
          : undefined

  const markerId = `amby-edge-marker-${id}`
  const markerColor = selected
    ? "var(--color-accent)"
    : typeof style?.stroke === "string"
      ? style.stroke
      : "color-mix(in srgb, var(--color-fg-muted) 78%, transparent)"
  const resolvedMarkerEnd =
    (d.toEnd ?? (markerEnd ? "arrow" : "none")) === "arrow" ? `url(#${markerId})` : undefined
  const resolvedMarkerStart =
    (d.fromEnd ?? (markerStart ? "arrow" : "none")) === "arrow" ? `url(#${markerId})` : undefined

  const commitLabel = () => {
    setEditing(false)
    if (tempLabel !== (d.label ?? "")) {
      setEdgeLabel?.(id, tempLabel)
    }
  }

  return (
    <>
      <defs>
        <marker
          id={markerId}
          viewBox="0 0 12 12"
          refX="10"
          refY="6"
          markerWidth="6.5"
          markerHeight="6.5"
          markerUnits="strokeWidth"
          orient="auto-start-reverse"
        >
          {renderMarkerShape(arrowStyle, markerColor)}
        </marker>
      </defs>
      <g
        onDoubleClick={(e) => {
          e.stopPropagation()
          setEditing(true)
        }}
      >
        {/* Obsidian-style soft wide halo on hover / selection */}
        <path
          d={edgePath}
          fill="none"
          className="canvas-edge-halo pointer-events-none"
          strokeWidth={18 * invScale}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <BaseEdge
          id={id}
          path={edgePath}
          markerEnd={resolvedMarkerEnd}
          markerStart={resolvedMarkerStart}
          interactionWidth={Math.round(36 * invScale)}
          style={{
            ...style,
            strokeWidth: (selected ? 2.6 : 1.8) * invScale,
            strokeDasharray,
            strokeLinecap: lineStyle === "dotted" ? "round" : undefined,
          }}
          className="cursor-pointer hover:stroke-accent"
        />
      </g>
      <EdgeLabelRenderer>
        {editing ? (
          <div
            className="nodrag nopan absolute z-30 inline-flex items-center rounded-md border-2 border-fg/45 bg-editor-bg text-sm font-medium text-fg shadow-2"
            style={{
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
              pointerEvents: "all",
            }}
          >
            <span
              aria-hidden="true"
              className="invisible min-w-6 whitespace-pre px-2 py-0.5 text-sm font-medium"
            >
              {tempLabel ? `${tempLabel}\u200B` : "\u200B"}
            </span>
            <input
              autoFocus
              size={1}
              value={tempLabel}
              aria-label={t("canvas.edgeLabel")}
              onChange={(e) => setTempLabel(e.target.value)}
              onBlur={commitLabel}
              onKeyDown={(e) => {
                if (isEnterKey(e)) {
                  e.preventDefault()
                  commitLabel()
                } else if (e.key === "Escape") {
                  e.preventDefault()
                  setTempLabel(d.label ?? "")
                  setEditing(false)
                }
              }}
              className="absolute inset-0 h-full w-full bg-transparent px-2 py-0.5 text-center text-sm font-medium text-fg outline-hidden"
            />
          </div>
        ) : d.label ? (
          <div
            className="nodrag nopan absolute z-10 cursor-pointer rounded-md border border-line/40 bg-editor-bg/95 px-2 py-0.5 text-sm font-medium text-fg hover:border-fg/35"
            style={{
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
              pointerEvents: "all",
            }}
            onDoubleClick={(e) => {
              e.stopPropagation()
              setEditing(true)
            }}
          >
            {d.label}
          </div>
        ) : null}
      </EdgeLabelRenderer>
    </>
  )
})
