"use client"

import { PointPanel } from "@/components/ui/fitted-panel"
import { Button } from "@/components/ui/button"
import { IconButton } from "@/components/ui/icon-button"
import * as React from "react"
import { formatShortcut } from "../keyboard-shortcuts"
import { userColorStyle } from "@/themes/user-color-style"
import { useTranslation } from "react-i18next"
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  AlignVerticalJustifyCenter,
  AlignVerticalJustifyEnd,
  AlignVerticalJustifyStart,
  ArrowDownToLine,
  ArrowUpToLine,
  Baseline,
  Bold,
  Cable,
  Copy,
  FileText,
  FolderPlus,
  Hand,
  Image as ImageIcon,
  LayoutTemplate,
  Lock,
  Maximize2,
  Minus,
  MousePointer2,
  MoveHorizontal,
  MoveRight,
  Network,
  Paintbrush,
  Palette,
  Redo2,
  Settings2,
  Shapes,
  StickyNote,
  Trash2,
  Undo2,
  Unlock,
  Workflow,
  ZoomIn,
  ZoomOut,
} from "lucide-react"

import { BackgroundVariant } from "@xyflow/react"
import { cn } from "@/lib/utils"
import {
  PRESET_COLOR_KEYS,
  colorToCss,
  type CanvasEdgeArrowStyle,
  type CanvasEdgeLineStyle,
  type CanvasEdgePathStyle,
  type CanvasFontWeight,
  type CanvasNodeShape,
  type CanvasTextAlign,
  type CanvasVerticalAlign,
} from "@/lib/canvas-format"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Switch } from "@/components/ui/switch"
import type { AlignmentType, DistributionAxis } from "./canvas-alignment"

const NODE_SHAPES: readonly CanvasNodeShape[] = [
  "rectangle",
  "pill",
  "diamond",
  "parallelogram",
  "circle",
  "predefined-process",
  "document",
  "database",
]

function NodeShapeIcon({ shape }: { shape: CanvasNodeShape }) {
  return (
    <svg className="size-4" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.5">
      {shape === "pill" ? (
        <rect x="2.5" y="5" width="13" height="8" rx="4" />
      ) : shape === "diamond" ? (
        <polygon points="9,3 15,9 9,15 3,9" strokeLinejoin="round" />
      ) : shape === "parallelogram" ? (
        <polygon points="5,5 15.5,5 13,13 2.5,13" strokeLinejoin="round" />
      ) : shape === "circle" ? (
        <circle cx="9" cy="9" r="5.5" />
      ) : shape === "predefined-process" ? (
        <>
          <rect x="2.5" y="4.5" width="13" height="9" rx="1.5" />
          <line x1="5.5" y1="4.5" x2="5.5" y2="13.5" />
          <line x1="12.5" y1="4.5" x2="12.5" y2="13.5" />
        </>
      ) : shape === "document" ? (
        <path d="M3 4.5h12v7.5q-3-1.8-6 0t-6 0z" strokeLinejoin="round" />
      ) : shape === "database" ? (
        <>
          <ellipse cx="9" cy="5.5" rx="5.5" ry="2" />
          <path d="M3.5 5.5v7c0 1.1 2.46 2 5.5 2s5.5-.9 5.5-2v-7" />
        </>
      ) : (
        <rect x="2.5" y="5" width="13" height="8" rx="1.5" />
      )}
    </svg>
  )
}

const EDGE_LINE_STYLES: readonly CanvasEdgeLineStyle[] = [
  "solid",
  "dotted",
  "dashed",
  "long-dashed",
]

const EDGE_PATH_STYLES: readonly CanvasEdgePathStyle[] = [
  "bezier",
  "straight",
  "step",
  "smoothstep",
]

const EDGE_ARROW_STYLES: readonly CanvasEdgeArrowStyle[] = [
  "triangle",
  "triangle-outline",
  "chevron",
  "diamond",
  "diamond-outline",
  "circle",
  "circle-outline",
  "bar",
]

function EdgeLineStyleIcon({ style }: { style: CanvasEdgeLineStyle }) {
  const dash =
    style === "dotted"
      ? "1.4 2.4"
      : style === "dashed"
        ? "3.5 2.4"
        : style === "long-dashed"
          ? "6 2.8"
          : undefined
  return (
    <svg className="size-4" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.6">
      <path
        d="M3.5 5h7.5a2 2 0 0 1 0 4h-4a2 2 0 0 0 0 4h7.5"
        strokeDasharray={dash}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

function EdgePathStyleIcon({ style }: { style: CanvasEdgePathStyle }) {
  return (
    <svg className="size-4" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.6">
      {style === "straight" ? (
        <line x1="3.5" y1="14.5" x2="14.5" y2="3.5" strokeLinecap="round" />
      ) : style === "step" ? (
        <path d="M5 4v5h8v5" strokeLinecap="square" strokeLinejoin="miter" />
      ) : style === "smoothstep" ? (
        <path
          d="M3.5 5.5 7 4l4 1.5L14.5 4v8.5L11 14l-4-1.5-3.5 1.5V5.5ZM7 4v8.5M11 5.5V14"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ) : (
        <path
          d="M11 4.5H6.5a2.25 2.25 0 0 0 0 4.5h5a2.25 2.25 0 0 1 0 4.5H7"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
    </svg>
  )
}

function EdgeArrowStyleIcon({ style }: { style: CanvasEdgeArrowStyle }) {
  return (
    <svg className="size-4" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.6">
      {style === "triangle" ? (
        <polygon points="5,4 14,9 5,14" fill="currentColor" stroke="none" />
      ) : style === "triangle-outline" ? (
        <polygon points="5,4 14,9 5,14" strokeLinejoin="round" />
      ) : style === "chevron" ? (
        <polyline points="5.5,4 12.5,9 5.5,14" strokeLinecap="round" strokeLinejoin="round" />
      ) : style === "diamond" ? (
        <polygon points="9,3.5 14.5,9 9,14.5 3.5,9" fill="currentColor" stroke="none" />
      ) : style === "diamond-outline" ? (
        <polygon points="9,4 14,9 9,14 4,9" strokeLinejoin="round" />
      ) : style === "circle" ? (
        <circle cx="9" cy="9" r="4.5" fill="currentColor" stroke="none" />
      ) : style === "circle-outline" ? (
        <circle cx="9" cy="9" r="4.2" />
      ) : (
        <line x1="9" y1="4" x2="9" y2="14" strokeLinecap="round" />
      )}
    </svg>
  )
}

export function ColorSwatches({
  onPick,
  variant = "card",
}: {
  onPick: (key: string | undefined) => void
  variant?: "card" | "text" | "edge"
}) {
  const { t } = useTranslation()
  const resetSwatchClass =
    variant === "text"
      ? "bg-fg border-fg/40"
      : variant === "edge"
        ? "bg-fg-muted border-fg/40"
        : "bg-surface-raised border-fg/50"
  return (
    <div className="flex items-center gap-1.5 px-2 py-1">
      <IconButton
        variant={null}
        size="icon-xs"
        type="button"
        label={t("canvas.reset")}
        onClick={() => onPick(undefined)}
        className={cn("rounded-full border hover:scale-110 size-4", resetSwatchClass)}
      />
      {PRESET_COLOR_KEYS.map((key) => (
        <IconButton
          variant={null}
          size="icon-xs"
          key={key}
          type="button"
          label={t(`canvas.colorNames.${key}`)}
          onClick={() => onPick(key)}
          className="rounded-full border border-fg/20 hover:scale-110 size-4"
          style={userColorStyle({ backgroundColor: colorToCss(key) })}
        />
      ))}
    </div>
  )
}

export interface MenuState {
  x: number
  y: number
  kind: "pane" | "node" | "edge"
  targetId?: string
  flow: { x: number; y: number }
}

export function MenuItem({
  onClick,
  children,
  danger,
}: {
  onClick: () => void
  children: React.ReactNode
  danger?: boolean
}) {
  return (
    <Button
      variant="row"
      size={null}
      type="button"
      onClick={onClick}
      className={cn(
        "w-full gap-2 rounded-lg px-2.5 py-1.5 text-xs",
        danger ? "text-danger hover:text-danger" : "text-fg",
        "h-auto min-w-0 shrink text-left whitespace-normal",
      )}
    >
      {children}
    </Button>
  )
}

import { ToolbarButton } from "../common/toolbar-button"

export interface CanvasObjectsToolbarProps {
  mode: "select" | "hand"
  onModeChange: (mode: "select" | "hand") => void
  connectorActive?: boolean
  onToggleConnector?: () => void
  onAddText: () => void
  onAddNote: () => void
  onAddBrush: () => void
  onAddImage: () => void
  onAddGroup: () => void
  onOpenTemplates?: (kind: "process" | "topic" | "project") => void
  onOpenMermaid?: () => void
}

export function CanvasObjectsToolbar({
  mode,
  onModeChange,
  connectorActive,
  onToggleConnector,
  onAddText,
  onAddNote,
  onAddBrush,
  onAddImage,
  onAddGroup,
  onOpenTemplates,
  onOpenMermaid,
}: CanvasObjectsToolbarProps) {
  const { t } = useTranslation()

  return (
    <div className="absolute bottom-2 left-4 z-10 flex max-w-[calc(100%-18rem)] min-w-18 flex-wrap items-center gap-1 rounded-xl border border-line/80 bg-editor-bg/95 p-1 shadow-2 backdrop-blur-md">
      {/* Group 1: Cursor, Hand, Brush */}
      <ToolbarButton
        title={t("canvas.modeSelect")}
        active={mode === "select" && !connectorActive}
        onClick={() => onModeChange("select")}
      >
        <MousePointer2 className="size-3.5" />
      </ToolbarButton>
      <ToolbarButton
        title={t("canvas.modeHand")}
        active={mode === "hand" && !connectorActive}
        onClick={() => onModeChange("hand")}
      >
        <Hand className="size-3.5" />
      </ToolbarButton>
      <ToolbarButton title={t("canvas.brush")} onClick={onAddBrush}>
        <Paintbrush className="size-3.5" />
      </ToolbarButton>

      <div className="mx-1 h-4 w-px bg-line/80" />

      {/* Group 2: Connector, Object, Note, Image, Group */}
      {onToggleConnector ? (
        <ToolbarButton
          title={t("canvas.connector")}
          active={connectorActive}
          onClick={onToggleConnector}
        >
          <Cable className="size-3.5" />
        </ToolbarButton>
      ) : null}
      <ToolbarButton title={t("canvas.cardObject")} onClick={onAddText}>
        <StickyNote className="size-3.5" />
      </ToolbarButton>
      <ToolbarButton title={t("canvas.noteCard")} onClick={onAddNote}>
        <FileText className="size-3.5" />
      </ToolbarButton>
      <ToolbarButton title={t("canvas.insertImage")} onClick={onAddImage}>
        <ImageIcon className="size-3.5" />
      </ToolbarButton>
      <ToolbarButton title={t("canvas.group")} onClick={onAddGroup}>
        <FolderPlus className="size-3.5" />
      </ToolbarButton>

      {onOpenTemplates || onOpenMermaid ? <div className="mx-1 h-4 w-px bg-line/80" /> : null}

      {/* Group 3: Ready-made sets of objects */}
      {onOpenTemplates ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton
              variant="toolbar"
              size="icon-compact"
              type="button"
              label={t("canvas.templates")}
              className="rounded-lg text-fg select-none"
            >
              <LayoutTemplate className="size-3.5" />
            </IconButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top" align="start" sideOffset={8}>
            <DropdownMenuItem onSelect={() => onOpenTemplates("process")}>
              {t("canvas.templateProcess")}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => onOpenTemplates("topic")}>
              {t("canvas.templateTopicMap")}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => onOpenTemplates("project")}>
              {t("canvas.templateProject")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
      {onOpenMermaid ? (
        <ToolbarButton title={t("canvas.mermaidTitle")} onClick={onOpenMermaid}>
          <Workflow className="size-3.5" />
        </ToolbarButton>
      ) : null}
    </div>
  )
}

export interface CanvasAreaControlsProps {
  canUndo: boolean
  canRedo: boolean
  onUndo: () => void
  onRedo: () => void
  onZoomIn: () => void
  onZoomOut: () => void
  onFitView: () => void
  isLocked?: boolean
  onToggleLock?: () => void
  snapGrid?: boolean
  onSnapGridChange?: (snap: boolean) => void
  snapGuides?: boolean
  onSnapGuidesChange?: (guides: boolean) => void
  bgVariant?: BackgroundVariant | "none"
  onBgVariantChange?: (variant: BackgroundVariant | "none") => void
}

export function CanvasAreaControls({
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onZoomIn,
  onZoomOut,
  onFitView,
  isLocked = false,
  onToggleLock,
  snapGrid = false,
  onSnapGridChange,
  snapGuides = true,
  onSnapGuidesChange,
  bgVariant = BackgroundVariant.Dots,
  onBgVariantChange,
}: CanvasAreaControlsProps) {
  const { t } = useTranslation()

  return (
    <div className="absolute bottom-3 right-3 z-10 flex items-center select-none">
      {/* Consolidated Area Controls Block */}
      <div className="flex items-center gap-0.5 rounded-xl border border-line/80 bg-editor-bg/95 p-1 shadow-2 backdrop-blur-md">
        <ToolbarButton title={t("canvas.zoomOut")} onClick={onZoomOut}>
          <ZoomOut className="size-3.5" />
        </ToolbarButton>
        <ToolbarButton title={t("canvas.zoomIn")} onClick={onZoomIn}>
          <ZoomIn className="size-3.5" />
        </ToolbarButton>

        <div className="mx-0.5 h-3.5 w-px bg-line/80" />

        <ToolbarButton title={t("canvas.fitView")} onClick={onFitView}>
          <Maximize2 className="size-3.5" />
        </ToolbarButton>

        {!isLocked && (
          <>
            <div className="mx-0.5 h-3.5 w-px bg-line/80" />
            <ToolbarButton
              title={`${t("canvas.undo")} (${formatShortcut("Mod+Z")})`}
              disabled={!canUndo}
              onClick={onUndo}
            >
              <Undo2 className="size-3.5" />
            </ToolbarButton>
            <ToolbarButton
              title={`${t("canvas.redo")} (${formatShortcut("Mod+Shift+Z")})`}
              disabled={!canRedo}
              onClick={onRedo}
            >
              <Redo2 className="size-3.5" />
            </ToolbarButton>
          </>
        )}

        <div className="mx-0.5 h-3.5 w-px bg-line/80" />

        {onToggleLock ? (
          <ToolbarButton
            title={isLocked ? t("docEditor.editMode") : t("docEditor.viewMode")}
            active={isLocked}
            onClick={onToggleLock}
          >
            {isLocked ? <Lock className="size-3.5" /> : <Unlock className="size-3.5" />}
          </ToolbarButton>
        ) : null}

        {onSnapGridChange && onBgVariantChange ? (
          <Popover>
            <PopoverTrigger asChild>
              <IconButton
                size="icon-compact"
                type="button"
                label={t("canvas.settings")}
                className="rounded-lg text-fg"
              >
                <Settings2 className="size-3.5" />
              </IconButton>
            </PopoverTrigger>
            <PopoverContent
              side="top"
              align="end"
              sideOffset={13}
              alignOffset={-5}
              className="w-56 rounded-xl border border-line/80 bg-surface-overlay/95 p-2.5 text-fg shadow-3 backdrop-blur-md"
            >
              <div className="flex flex-col gap-2">
                <span className="text-xs font-semibold text-fg">{t("canvas.settings")}</span>

                <div className="flex items-center justify-between gap-2 py-0.5">
                  <span className="text-xs text-fg/90">{t("canvas.snapGrid")}</span>
                  <Switch checked={snapGrid} onCheckedChange={onSnapGridChange} />
                </div>

                {onSnapGuidesChange ? (
                  <div className="flex items-center justify-between gap-2 py-0.5">
                    <span className="text-xs text-fg/90">{t("canvas.snapGuides")}</span>
                    <Switch checked={snapGuides} onCheckedChange={onSnapGuidesChange} />
                  </div>
                ) : null}

                <div className="pt-2 border-t border-line/70">
                  <span className="text-2xs font-medium text-fg-muted">{t("canvas.bgStyle")}</span>
                  <div className="mt-1.5 grid grid-cols-4 gap-1.5">
                    <IconButton
                      variant={null}
                      size="icon-sm"
                      type="button"
                      label={t("canvas.bgDots")}
                      onClick={() => onBgVariantChange(BackgroundVariant.Dots)}
                      className={cn(
                        "rounded-lg border",
                        bgVariant === BackgroundVariant.Dots
                          ? "border-accent bg-accent text-fg-on-accent shadow-1 font-semibold"
                          : "border-line/60 text-fg-muted hover:border-line hover:bg-surface-hover hover:text-fg",
                        "w-auto",
                      )}
                    >
                      <svg className="size-4" viewBox="0 0 16 16" fill="currentColor">
                        <circle cx="3" cy="3" r="1.2" />
                        <circle cx="8" cy="3" r="1.2" />
                        <circle cx="13" cy="3" r="1.2" />
                        <circle cx="3" cy="8" r="1.2" />
                        <circle cx="8" cy="8" r="1.2" />
                        <circle cx="13" cy="8" r="1.2" />
                        <circle cx="3" cy="13" r="1.2" />
                        <circle cx="8" cy="13" r="1.2" />
                        <circle cx="13" cy="13" r="1.2" />
                      </svg>
                    </IconButton>
                    <IconButton
                      variant={null}
                      size="icon-sm"
                      type="button"
                      label={t("canvas.bgLines")}
                      onClick={() => onBgVariantChange(BackgroundVariant.Lines)}
                      className={cn(
                        "rounded-lg border",
                        bgVariant === BackgroundVariant.Lines
                          ? "border-accent bg-accent text-fg-on-accent shadow-1 font-semibold"
                          : "border-line/60 text-fg-muted hover:border-line hover:bg-surface-hover hover:text-fg",
                        "w-auto",
                      )}
                    >
                      <svg
                        className="size-4"
                        viewBox="0 0 16 16"
                        stroke="currentColor"
                        strokeWidth="1.2"
                      >
                        <line x1="1" y1="5.5" x2="15" y2="5.5" />
                        <line x1="1" y1="10.5" x2="15" y2="10.5" />
                        <line x1="5.5" y1="1" x2="5.5" y2="15" />
                        <line x1="10.5" y1="1" x2="10.5" y2="15" />
                      </svg>
                    </IconButton>
                    <IconButton
                      variant={null}
                      size="icon-sm"
                      type="button"
                      label={t("canvas.bgCross")}
                      onClick={() => onBgVariantChange(BackgroundVariant.Cross)}
                      className={cn(
                        "rounded-lg border",
                        bgVariant === BackgroundVariant.Cross
                          ? "border-accent bg-accent text-fg-on-accent shadow-1 font-semibold"
                          : "border-line/60 text-fg-muted hover:border-line hover:bg-surface-hover hover:text-fg",
                        "w-auto",
                      )}
                    >
                      <svg
                        className="size-4"
                        viewBox="0 0 16 16"
                        stroke="currentColor"
                        strokeWidth="1.2"
                      >
                        <line x1="2" y1="4" x2="6" y2="4" />
                        <line x1="4" y1="2" x2="4" y2="6" />
                        <line x1="10" y1="4" x2="14" y2="4" />
                        <line x1="12" y1="2" x2="12" y2="6" />
                        <line x1="6" y1="12" x2="10" y2="12" />
                        <line x1="8" y1="10" x2="8" y2="14" />
                      </svg>
                    </IconButton>
                    <IconButton
                      variant={null}
                      size="icon-sm"
                      type="button"
                      label={t("canvas.bgNone")}
                      onClick={() => onBgVariantChange("none")}
                      className={cn(
                        "rounded-lg border",
                        bgVariant === "none"
                          ? "border-accent bg-accent text-fg-on-accent shadow-1 font-semibold"
                          : "border-line/60 text-fg-muted hover:border-line hover:bg-surface-hover hover:text-fg",
                        "w-auto",
                      )}
                    >
                      <svg
                        className="size-4"
                        viewBox="0 0 16 16"
                        stroke="currentColor"
                        strokeWidth="1.2"
                        fill="none"
                      >
                        <rect x="2.5" y="2.5" width="11" height="11" rx="2" strokeDasharray="2 2" />
                        <line x1="3" y1="13" x2="13" y2="3" />
                      </svg>
                    </IconButton>
                  </div>
                </div>
              </div>
            </PopoverContent>
          </Popover>
        ) : null}
      </div>
    </div>
  )
}

export interface CanvasSelectionBarProps {
  anchor?: { x: number; y: number; popoverSide: "top" | "bottom" } | null
  selectedNodeCount: number
  selectedTextNodeCount?: number
  selectedEdgeCount: number
  textAlign?: CanvasTextAlign
  verticalAlign?: CanvasVerticalAlign
  fontWeight?: CanvasFontWeight
  textColor?: string
  nodeShape?: CanvasNodeShape
  onSetNodeShape?: (shape: CanvasNodeShape) => void
  onSetTextAlign?: (align: CanvasTextAlign) => void
  onSetVerticalAlign?: (align: CanvasVerticalAlign) => void
  onToggleBold?: () => void
  onSetTextColor?: (color?: string) => void
  onSetColor: (color?: string) => void
  onGroupSelection: () => void
  onAlign: (type: AlignmentType) => void
  onDistribute: (axis: DistributionAxis) => void
  onDuplicate: () => void
  onBringToFront: () => void
  onSendToBack: () => void
  onDelete: () => void
  // For edge:
  edgeArrowMode?: "to" | "both" | "none"
  edgePathStyle?: CanvasEdgePathStyle
  edgeLineStyle?: CanvasEdgeLineStyle
  edgeArrowStyle?: CanvasEdgeArrowStyle
  onSetEdgePathStyle?: (style: CanvasEdgePathStyle) => void
  onSetEdgeLineStyle?: (style: CanvasEdgeLineStyle) => void
  onSetEdgeArrowStyle?: (style: CanvasEdgeArrowStyle) => void
  onCycleArrows?: (mode: "to" | "both" | "none") => void
}

export function CanvasSelectionBar({
  anchor,
  selectedNodeCount,
  selectedTextNodeCount = 0,
  selectedEdgeCount,
  textAlign = "left",
  verticalAlign = "top",
  fontWeight = "normal",
  textColor,
  nodeShape = "rectangle",
  onSetNodeShape,
  onSetTextAlign,
  onSetVerticalAlign,
  onToggleBold,
  onSetTextColor,
  onSetColor,
  onGroupSelection,
  onAlign,
  onDistribute,
  onDuplicate,
  onBringToFront,
  onSendToBack,
  onDelete,
  edgeArrowMode = "to",
  edgePathStyle = "bezier",
  edgeLineStyle = "solid",
  edgeArrowStyle = "triangle",
  onSetEdgePathStyle,
  onSetEdgeLineStyle,
  onSetEdgeArrowStyle,
  onCycleArrows,
}: CanvasSelectionBarProps) {
  const { t } = useTranslation()

  if (selectedNodeCount === 0 && selectedEdgeCount === 0) return null

  const resolvedTextColor = colorToCss(textColor)
  const popoverSide = anchor?.popoverSide ?? "top"

  return (
    <div
      className={cn(
        "absolute z-20 flex items-center gap-1.5 rounded-xl border border-line/80 bg-editor-bg/95 p-1.5 shadow-4 backdrop-blur-md",
        !anchor && "bottom-14 left-4",
      )}
      style={anchor ? { left: anchor.x, top: anchor.y, transform: "translateX(-50%)" } : undefined}
    >
      {/* Node selection tools */}
      {selectedNodeCount > 0 ? (
        <>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton
                size="icon-compact"
                type="button"
                label={t("canvas.color")}
                className="rounded-lg text-fg"
              >
                <Palette className="size-3.5" />
              </IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent side={popoverSide} sideOffset={8} className="p-1">
              <ColorSwatches onPick={onSetColor} variant="card" />
            </DropdownMenuContent>
          </DropdownMenu>

          {selectedTextNodeCount > 0 &&
          onToggleBold &&
          onSetTextAlign &&
          onSetVerticalAlign &&
          onSetTextColor ? (
            <>
              <div className="mx-0.5 h-4 w-px bg-line/80" />

              <ToolbarButton
                title={t("canvas.textBold")}
                active={fontWeight === "bold"}
                onClick={onToggleBold}
              >
                <Bold className="size-3.5" />
              </ToolbarButton>

              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <IconButton
                    size="icon-compact"
                    type="button"
                    label={t("canvas.textColor")}
                    className="rounded-lg text-fg"
                    style={
                      resolvedTextColor ? userColorStyle({ color: resolvedTextColor }) : undefined
                    }
                  >
                    <Baseline className="size-3.5" />
                  </IconButton>
                </DropdownMenuTrigger>
                <DropdownMenuContent side={popoverSide} sideOffset={8} className="p-1">
                  <ColorSwatches onPick={onSetTextColor} variant="text" />
                </DropdownMenuContent>
              </DropdownMenu>

              <Popover>
                <PopoverTrigger asChild>
                  <IconButton
                    size="icon-compact"
                    type="button"
                    label={t("canvas.textPosition")}
                    className="rounded-lg text-fg"
                  >
                    {textAlign === "center" ? (
                      <AlignCenter className="size-3.5" />
                    ) : textAlign === "right" ? (
                      <AlignRight className="size-3.5" />
                    ) : (
                      <AlignLeft className="size-3.5" />
                    )}
                  </IconButton>
                </PopoverTrigger>
                <PopoverContent
                  side={popoverSide}
                  align="start"
                  sideOffset={8}
                  className="w-auto rounded-xl border border-line/80 bg-surface-overlay/95 p-2 text-fg shadow-3 backdrop-blur-md"
                >
                  <div className="flex flex-col gap-1.5">
                    <div className="flex items-center gap-1">
                      <ToolbarButton
                        title={t("canvas.alignLeft")}
                        active={textAlign === "left"}
                        onClick={() => onSetTextAlign("left")}
                      >
                        <AlignLeft className="size-3.5" />
                      </ToolbarButton>
                      <ToolbarButton
                        title={t("canvas.alignCenter")}
                        active={textAlign === "center"}
                        onClick={() => onSetTextAlign("center")}
                      >
                        <AlignCenter className="size-3.5" />
                      </ToolbarButton>
                      <ToolbarButton
                        title={t("canvas.alignRight")}
                        active={textAlign === "right"}
                        onClick={() => onSetTextAlign("right")}
                      >
                        <AlignRight className="size-3.5" />
                      </ToolbarButton>
                    </div>
                    <div className="h-px bg-line/60" />
                    <div className="flex items-center gap-1">
                      <ToolbarButton
                        title={t("canvas.alignTop")}
                        active={verticalAlign === "top"}
                        onClick={() => onSetVerticalAlign("top")}
                      >
                        <AlignVerticalJustifyStart className="size-3.5" />
                      </ToolbarButton>
                      <ToolbarButton
                        title={t("canvas.alignMiddle")}
                        active={verticalAlign === "middle"}
                        onClick={() => onSetVerticalAlign("middle")}
                      >
                        <AlignVerticalJustifyCenter className="size-3.5" />
                      </ToolbarButton>
                      <ToolbarButton
                        title={t("canvas.alignBottom")}
                        active={verticalAlign === "bottom"}
                        onClick={() => onSetVerticalAlign("bottom")}
                      >
                        <AlignVerticalJustifyEnd className="size-3.5" />
                      </ToolbarButton>
                    </div>
                  </div>
                </PopoverContent>
              </Popover>

              {onSetNodeShape ? (
                <Popover>
                  <PopoverTrigger asChild>
                    <IconButton
                      size="icon-compact"
                      type="button"
                      label={t("canvas.nodeShape")}
                      className="rounded-lg text-fg"
                    >
                      <Shapes className="size-3.5" />
                    </IconButton>
                  </PopoverTrigger>
                  <PopoverContent
                    side={popoverSide}
                    align="center"
                    sideOffset={8}
                    className="w-auto rounded-xl border border-line/80 bg-surface-overlay/95 p-1.5 text-fg shadow-3 backdrop-blur-md"
                  >
                    <div className="flex items-center gap-1">
                      {NODE_SHAPES.map((sh) => (
                        <ToolbarButton
                          key={sh}
                          title={t("canvas.nodeShape")}
                          active={nodeShape === sh}
                          onClick={() => onSetNodeShape(sh)}
                        >
                          <NodeShapeIcon shape={sh} />
                        </ToolbarButton>
                      ))}
                    </div>
                  </PopoverContent>
                </Popover>
              ) : null}

              <div className="mx-0.5 h-4 w-px bg-line/80" />
            </>
          ) : null}

          {selectedNodeCount >= 2 ? (
            <>
              <ToolbarButton title={t("canvas.groupSelection")} onClick={onGroupSelection}>
                <FolderPlus className="size-3.5" />
              </ToolbarButton>

              {/* Align Dropdown */}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <IconButton
                    size="icon-compact"
                    type="button"
                    label={t("canvas.align")}
                    className="rounded-lg text-fg"
                  >
                    <AlignCenter className="size-3.5" />
                  </IconButton>
                </DropdownMenuTrigger>
                <DropdownMenuContent side={popoverSide} sideOffset={8} className="w-44 text-xs">
                  <DropdownMenuItem onClick={() => onAlign("left")}>
                    <AlignLeft className="mr-2 size-3.5" />
                    {t("canvas.alignLeft")}
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => onAlign("center")}>
                    <AlignCenter className="mr-2 size-3.5" />
                    {t("canvas.alignCenter")}
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => onAlign("right")}>
                    <AlignRight className="mr-2 size-3.5" />
                    {t("canvas.alignRight")}
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={() => onAlign("top")}>
                    {t("canvas.alignTop")}
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => onAlign("middle")}>
                    {t("canvas.alignMiddle")}
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => onAlign("bottom")}>
                    {t("canvas.alignBottom")}
                  </DropdownMenuItem>

                  {selectedNodeCount >= 3 ? (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem onClick={() => onDistribute("horizontal")}>
                        {t("canvas.distributeHorizontal")}
                      </DropdownMenuItem>
                      <DropdownMenuItem onClick={() => onDistribute("vertical")}>
                        {t("canvas.distributeVertical")}
                      </DropdownMenuItem>
                    </>
                  ) : null}
                </DropdownMenuContent>
              </DropdownMenu>
            </>
          ) : null}

          <ToolbarButton title={t("canvas.duplicate")} onClick={onDuplicate}>
            <Copy className="size-3.5" />
          </ToolbarButton>
          <ToolbarButton title={t("canvas.bringToFront")} onClick={onBringToFront}>
            <ArrowUpToLine className="size-3.5" />
          </ToolbarButton>
          <ToolbarButton title={t("canvas.sendToBack")} onClick={onSendToBack}>
            <ArrowDownToLine className="size-3.5" />
          </ToolbarButton>
        </>
      ) : null}

      {/* Edge selection tools */}
      {selectedEdgeCount > 0 && selectedNodeCount === 0 ? (
        <>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton
                size="icon-compact"
                type="button"
                label={t("canvas.color")}
                className="rounded-lg text-fg"
              >
                <Palette className="size-3.5" />
              </IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent side={popoverSide} sideOffset={8} className="p-1">
              <ColorSwatches onPick={onSetColor} variant="edge" />
            </DropdownMenuContent>
          </DropdownMenu>

          <Popover>
            <PopoverTrigger asChild>
              <IconButton
                size="icon-compact"
                type="button"
                label={
                  edgeArrowMode === "both"
                    ? t("canvas.arrowBoth")
                    : edgeArrowMode === "none"
                      ? t("canvas.noArrows")
                      : t("canvas.arrowRight")
                }
                className="rounded-lg text-fg"
              >
                {edgeArrowMode === "both" ? (
                  <MoveHorizontal className="size-3.5" />
                ) : edgeArrowMode === "none" ? (
                  <Minus className="size-3.5" />
                ) : (
                  <MoveRight className="size-3.5" />
                )}
              </IconButton>
            </PopoverTrigger>
            <PopoverContent
              side={popoverSide}
              align="center"
              sideOffset={8}
              className="w-auto rounded-xl border border-line/80 bg-surface-overlay/95 p-1.5 text-fg shadow-3 backdrop-blur-md"
            >
              <div className="flex items-center gap-1">
                <ToolbarButton
                  title={t("canvas.arrowRight")}
                  active={edgeArrowMode === "to"}
                  onClick={() => onCycleArrows?.("to")}
                >
                  <MoveRight className="size-3.5" />
                </ToolbarButton>
                <ToolbarButton
                  title={t("canvas.arrowBoth")}
                  active={edgeArrowMode === "both"}
                  onClick={() => onCycleArrows?.("both")}
                >
                  <MoveHorizontal className="size-3.5" />
                </ToolbarButton>
                <ToolbarButton
                  title={t("canvas.noArrows")}
                  active={edgeArrowMode === "none"}
                  onClick={() => onCycleArrows?.("none")}
                >
                  <Minus className="size-3.5" />
                </ToolbarButton>
              </div>
            </PopoverContent>
          </Popover>

          {onSetEdgeLineStyle ? (
            <Popover>
              <PopoverTrigger asChild>
                <IconButton
                  size="icon-compact"
                  type="button"
                  label={t("canvas.edgeLineStyle")}
                  className="rounded-lg text-fg"
                >
                  <EdgeLineStyleIcon style={edgeLineStyle} />
                </IconButton>
              </PopoverTrigger>
              <PopoverContent
                side="top"
                align="center"
                sideOffset={8}
                className="w-auto rounded-xl border border-line/80 bg-surface-overlay/95 p-1.5 text-fg shadow-3 backdrop-blur-md"
              >
                <div className="flex items-center gap-1">
                  {EDGE_LINE_STYLES.map((st) => (
                    <ToolbarButton
                      key={st}
                      title={t("canvas.edgeLineStyle")}
                      active={edgeLineStyle === st}
                      onClick={() => onSetEdgeLineStyle(st)}
                    >
                      <EdgeLineStyleIcon style={st} />
                    </ToolbarButton>
                  ))}
                </div>
              </PopoverContent>
            </Popover>
          ) : null}

          {onSetEdgeArrowStyle ? (
            <Popover>
              <PopoverTrigger asChild>
                <IconButton
                  size="icon-compact"
                  type="button"
                  label={t("canvas.edgeArrowStyle")}
                  className="rounded-lg text-fg"
                >
                  <EdgeArrowStyleIcon
                    style={edgeArrowStyle === "triangle" ? "triangle-outline" : edgeArrowStyle}
                  />
                </IconButton>
              </PopoverTrigger>
              <PopoverContent
                side="top"
                align="center"
                sideOffset={8}
                className="w-auto rounded-xl border border-line/80 bg-surface-overlay/95 p-1.5 text-fg shadow-3 backdrop-blur-md"
              >
                <div className="flex items-center gap-1">
                  {EDGE_ARROW_STYLES.map((st) => (
                    <ToolbarButton
                      key={st}
                      title={t("canvas.edgeArrowStyle")}
                      active={edgeArrowStyle === st}
                      onClick={() => onSetEdgeArrowStyle(st)}
                    >
                      <EdgeArrowStyleIcon style={st} />
                    </ToolbarButton>
                  ))}
                </div>
              </PopoverContent>
            </Popover>
          ) : null}

          {onSetEdgePathStyle ? (
            <Popover>
              <PopoverTrigger asChild>
                <IconButton
                  size="icon-compact"
                  type="button"
                  label={t("canvas.edgePathStyle")}
                  className="rounded-lg text-fg"
                >
                  <EdgePathStyleIcon style={edgePathStyle} />
                </IconButton>
              </PopoverTrigger>
              <PopoverContent
                side="top"
                align="center"
                sideOffset={8}
                className="w-auto rounded-xl border border-line/80 bg-surface-overlay/95 p-1.5 text-fg shadow-3 backdrop-blur-md"
              >
                <div className="flex items-center gap-1">
                  {EDGE_PATH_STYLES.map((st) => (
                    <ToolbarButton
                      key={st}
                      title={t("canvas.edgePathStyle")}
                      active={edgePathStyle === st}
                      onClick={() => onSetEdgePathStyle(st)}
                    >
                      <EdgePathStyleIcon style={st} />
                    </ToolbarButton>
                  ))}
                </div>
              </PopoverContent>
            </Popover>
          ) : null}
        </>
      ) : null}

      <div className="mx-0.5 h-4 w-px bg-line/80" />

      <ToolbarButton title={t("canvas.delete")} onClick={onDelete}>
        <Trash2 className="size-3.5 text-danger" />
      </ToolbarButton>
    </div>
  )
}

export function CanvasContextMenu({
  menu,
  onClose,
  onAddNode,
  hasClipboard,
  onPasteClipboard,
  onDuplicateNode,
  onBringToFront,
  onSendToBack,
  onSetNodeColor,
  onRemoveNode,
  targetEdgeData,
  onCycleArrows,
  onSetEdgeLineStyle,
  onSetEdgePathStyle,
  onSetEdgeArrowStyle,
  onSetEdgeColor,
  onRemoveEdge,
  onAutoLayout,
}: {
  menu: MenuState | null
  onClose: () => void
  onAddNode: (type: "text" | "file" | "group", flowPos: { x: number; y: number }) => void
  hasClipboard: boolean
  onPasteClipboard: () => void
  onDuplicateNode: (id: string) => void
  onBringToFront: (id: string) => void
  onSendToBack: (id: string) => void
  onSetNodeColor: (id: string, color?: string) => void
  onRemoveNode: (id: string) => void
  targetEdgeData?: {
    toEnd?: "none" | "arrow"
    fromEnd?: "none" | "arrow"
    pathStyle?: CanvasEdgePathStyle
    lineStyle?: CanvasEdgeLineStyle
    arrowStyle?: CanvasEdgeArrowStyle
  }
  onCycleArrows: (id: string, mode: "to" | "both" | "none") => void
  onSetEdgeLineStyle?: (id: string, style: CanvasEdgeLineStyle) => void
  onSetEdgePathStyle?: (id: string, style: CanvasEdgePathStyle) => void
  onSetEdgeArrowStyle?: (id: string, style: CanvasEdgeArrowStyle) => void
  onSetEdgeColor: (id: string, color?: string) => void
  onRemoveEdge: (id: string) => void
  onAutoLayout?: () => void
}) {
  const { t } = useTranslation()
  if (!menu) return null

  const activeArrowMode: "to" | "both" | "none" =
    targetEdgeData?.toEnd === "arrow" && targetEdgeData?.fromEnd === "arrow"
      ? "both"
      : targetEdgeData?.toEnd === "none" && targetEdgeData?.fromEnd === "none"
        ? "none"
        : "to"
  const activeLineStyle: CanvasEdgeLineStyle = targetEdgeData?.lineStyle ?? "solid"
  const activePathStyle: CanvasEdgePathStyle = targetEdgeData?.pathStyle ?? "bezier"
  const activeArrowStyle: CanvasEdgeArrowStyle = targetEdgeData?.arrowStyle ?? "triangle"

  return (
    <>
      {/* This click-catcher dismisses the canvas action list without blocking the canvas as a modal. */}
      <div
        className="fixed inset-0 z-20"
        onClick={onClose}
        onContextMenu={(e) => {
          e.preventDefault()
          onClose()
        }}
      />
      <PointPanel
        x={menu.x}
        y={menu.y}
        className="fixed z-30 min-w-[216px] overflow-hidden rounded-xl border border-line/80 bg-surface-overlay/95 p-1.5 shadow-4 backdrop-blur-md"
      >
        {menu.kind === "pane" ? (
          <>
            <MenuItem
              onClick={() => {
                onAddNode("text", menu.flow)
                onClose()
              }}
            >
              <StickyNote className="size-3.5 text-fg-muted" />
              {t("canvas.textCard")}
            </MenuItem>
            <MenuItem
              onClick={() => {
                onAddNode("file", menu.flow)
                onClose()
              }}
            >
              <FileText className="size-3.5 text-fg-muted" />
              {t("canvas.noteCard")}
            </MenuItem>
            <MenuItem
              onClick={() => {
                onAddNode("group", menu.flow)
                onClose()
              }}
            >
              <FolderPlus className="size-3.5 text-fg-muted" />
              {t("canvas.group")}
            </MenuItem>
            {hasClipboard ? (
              <MenuItem
                onClick={() => {
                  onPasteClipboard()
                  onClose()
                }}
              >
                <Copy className="size-3.5 text-fg-muted" />
                {t("canvas.paste")}
              </MenuItem>
            ) : null}
            {onAutoLayout ? (
              <>
                <div className="my-1 border-t border-line/60" />
                <MenuItem
                  onClick={() => {
                    onAutoLayout()
                    onClose()
                  }}
                >
                  <Network className="size-3.5 text-fg-muted" />
                  {t("canvas.autoLayout")}
                </MenuItem>
              </>
            ) : null}
          </>
        ) : menu.kind === "node" && menu.targetId ? (
          <>
            <MenuItem
              onClick={() => {
                onDuplicateNode(menu.targetId!)
                onClose()
              }}
            >
              <Copy className="size-3.5 text-fg-muted" />
              {t("canvas.duplicate")}
            </MenuItem>
            <MenuItem
              onClick={() => {
                onBringToFront(menu.targetId!)
                onClose()
              }}
            >
              <ArrowUpToLine className="size-3.5 text-fg-muted" />
              {t("canvas.bringToFront")}
            </MenuItem>
            <MenuItem
              onClick={() => {
                onSendToBack(menu.targetId!)
                onClose()
              }}
            >
              <ArrowDownToLine className="size-3.5 text-fg-muted" />
              {t("canvas.sendToBack")}
            </MenuItem>
            <div className="my-1 border-t border-line/60" />
            <div className="flex items-center gap-1 px-1.5 py-1 text-fg-muted">
              <Palette className="ml-1 size-3.5 shrink-0" />
              <ColorSwatches
                onPick={(c) => {
                  onSetNodeColor(menu.targetId!, c)
                  onClose()
                }}
              />
            </div>
            <div className="my-1 border-t border-line/60" />
            <MenuItem
              danger
              onClick={() => {
                onRemoveNode(menu.targetId!)
                onClose()
              }}
            >
              <Trash2 className="size-3.5" />
              {t("canvas.delete")}
            </MenuItem>
          </>
        ) : menu.kind === "edge" && menu.targetId ? (
          <>
            <div className="flex items-center justify-between gap-2 px-2 py-1">
              <span className="text-xs text-fg-muted">
                {t("canvas.arrowRight").replace(/\s*→$/, "")}
              </span>
              <div className="flex items-center gap-0.5">
                <ToolbarButton
                  title={t("canvas.arrowRight")}
                  active={activeArrowMode === "to"}
                  onClick={() => {
                    onCycleArrows(menu.targetId!, "to")
                    onClose()
                  }}
                >
                  <MoveRight className="size-3.5" />
                </ToolbarButton>
                <ToolbarButton
                  title={t("canvas.arrowBoth")}
                  active={activeArrowMode === "both"}
                  onClick={() => {
                    onCycleArrows(menu.targetId!, "both")
                    onClose()
                  }}
                >
                  <MoveHorizontal className="size-3.5" />
                </ToolbarButton>
                <ToolbarButton
                  title={t("canvas.noArrows")}
                  active={activeArrowMode === "none"}
                  onClick={() => {
                    onCycleArrows(menu.targetId!, "none")
                    onClose()
                  }}
                >
                  <Minus className="size-3.5" />
                </ToolbarButton>
              </div>
            </div>

            {onSetEdgeLineStyle ? (
              <div className="flex items-center justify-between gap-2 px-2 py-1">
                <span className="text-xs text-fg-muted">{t("canvas.edgeLineStyle")}</span>
                <div className="flex items-center gap-0.5">
                  {EDGE_LINE_STYLES.map((st) => (
                    <ToolbarButton
                      key={st}
                      title={t("canvas.edgeLineStyle")}
                      active={activeLineStyle === st}
                      onClick={() => {
                        onSetEdgeLineStyle(menu.targetId!, st)
                        onClose()
                      }}
                    >
                      <EdgeLineStyleIcon style={st} />
                    </ToolbarButton>
                  ))}
                </div>
              </div>
            ) : null}

            {onSetEdgeArrowStyle ? (
              <div className="flex flex-col gap-1 px-2 py-1">
                <span className="text-xs text-fg-muted">{t("canvas.edgeArrowStyle")}</span>
                <div className="grid grid-cols-4 gap-0.5">
                  {EDGE_ARROW_STYLES.map((st) => (
                    <ToolbarButton
                      key={st}
                      title={t("canvas.edgeArrowStyle")}
                      active={activeArrowStyle === st}
                      onClick={() => {
                        onSetEdgeArrowStyle(menu.targetId!, st)
                        onClose()
                      }}
                    >
                      <EdgeArrowStyleIcon style={st} />
                    </ToolbarButton>
                  ))}
                </div>
              </div>
            ) : null}

            {onSetEdgePathStyle ? (
              <div className="flex items-center justify-between gap-2 px-2 py-1">
                <span className="text-xs text-fg-muted">{t("canvas.edgePathStyle")}</span>
                <div className="flex items-center gap-0.5">
                  {EDGE_PATH_STYLES.map((st) => (
                    <ToolbarButton
                      key={st}
                      title={t("canvas.edgePathStyle")}
                      active={activePathStyle === st}
                      onClick={() => {
                        onSetEdgePathStyle(menu.targetId!, st)
                        onClose()
                      }}
                    >
                      <EdgePathStyleIcon style={st} />
                    </ToolbarButton>
                  ))}
                </div>
              </div>
            ) : null}

            <div className="my-1 border-t border-line/60" />
            <div className="flex items-center gap-1 px-1.5 py-1 text-fg-muted">
              <Palette className="ml-1 size-3.5 shrink-0" />
              <ColorSwatches
                variant="edge"
                onPick={(c) => {
                  onSetEdgeColor(menu.targetId!, c)
                  onClose()
                }}
              />
            </div>
            <div className="my-1 border-t border-line/60" />
            <MenuItem
              danger
              onClick={() => {
                onRemoveEdge(menu.targetId!)
                onClose()
              }}
            >
              <Trash2 className="size-3.5" />
              {t("canvas.delete")}
            </MenuItem>
          </>
        ) : null}
      </PointPanel>
    </>
  )
}
