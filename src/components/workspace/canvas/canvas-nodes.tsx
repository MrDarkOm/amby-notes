"use client"

import { IconButton } from "@/components/ui/icon-button"
import * as React from "react"
import { useTranslation } from "react-i18next"
import { userColorStyle } from "@/themes/user-color-style"
import { Handle, Position, NodeResizer, type NodeProps } from "@xyflow/react"
import {
  CircleMinus,
  CirclePlus,
  FileText,
  FileX,
  Image as ImageIcon,
  Paintbrush,
  SquareArrowOutUpRight,
} from "lucide-react"

import { cn } from "@/lib/utils"
import {
  colorToCss,
  type CanvasNodeShape,
  type FileNodeData,
  type GroupNodeData,
  type TextNodeData,
  type UnknownNodeData,
} from "@/lib/canvas-format"
import { isSketchPath } from "@/lib/sketch-format"
import { toAssetUrl, readFile } from "@/lib/storage"
import { useCanvasCtx, useCanvasZoom } from "./canvas-context"
import { IMAGE_RE, pathStem, renderCardHtml, resolveVaultFilePath } from "./canvas-markdown"
import { useViewStateStore } from "../use-view-state-store"
import { TreeIcon } from "../tree/tree-icons"
import { isEnterKey } from "@/lib/keyboard"

const SIDES: Array<{ side: "top" | "right" | "bottom" | "left"; pos: Position }> = [
  { side: "top", pos: Position.Top },
  { side: "right", pos: Position.Right },
  { side: "bottom", pos: Position.Bottom },
  { side: "left", pos: Position.Left },
]

function cardColorStyle(accent?: string, selected?: boolean): React.CSSProperties | undefined {
  if (!accent) return undefined
  return userColorStyle({
    ...(selected ? {} : { borderColor: `color-mix(in srgb, ${accent} 82%, transparent)` }),
    backgroundColor: `color-mix(in srgb, ${accent} 9%, var(--color-surface-raised))`,
  })
}

function cardHeaderColorStyle(accent?: string): React.CSSProperties | undefined {
  if (!accent) return undefined
  return userColorStyle({
    borderColor: `color-mix(in srgb, ${accent} 28%, transparent)`,
    backgroundColor: `color-mix(in srgb, ${accent} 15%, var(--color-surface-raised))`,
  })
}

export function SideHandles({
  disabled,
  forceVisible,
}: {
  disabled?: boolean
  forceVisible?: boolean
}) {
  if (disabled) return null
  const base = cn(
    "z-20! size-3.5! rounded-full! border-2! border-surface! bg-accent! transition-all duration-150",
    forceVisible
      ? "opacity-85! hover:opacity-100! hover:scale-125"
      : "opacity-0! hover:opacity-100! hover:scale-125 [&.connectingto]:opacity-100! [&.connectingfrom]:opacity-100!",
  )
  return (
    <>
      {SIDES.map(({ side, pos }) => (
        <React.Fragment key={side}>
          <Handle id={`t-${side}`} type="target" position={pos} className={base} />
          <Handle id={`s-${side}`} type="source" position={pos} className={base} />
        </React.Fragment>
      ))}
    </>
  )
}

function CardSvgShape({
  shape,
  accent,
  selected,
}: {
  shape: CanvasNodeShape
  accent?: string
  selected?: boolean
}) {
  const fill = accent
    ? `color-mix(in srgb, ${accent} 8%, var(--color-surface-raised))`
    : "var(--color-surface-raised)"
  const stroke = selected
    ? "var(--color-accent)"
    : accent
      ? `color-mix(in srgb, ${accent} 82%, transparent)`
      : "color-mix(in srgb, var(--color-fg) 40%, transparent)"
  const strokeWidth = selected ? 2.5 : 2

  return (
    <svg
      className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
    >
      {shape === "diamond" ? (
        <polygon
          points="50,1 99,50 50,99 1,50"
          fill={fill}
          stroke={stroke}
          strokeWidth={strokeWidth}
          vectorEffect="non-scaling-stroke"
        />
      ) : shape === "parallelogram" ? (
        <polygon
          points="14,1 99,1 86,99 1,99"
          fill={fill}
          stroke={stroke}
          strokeWidth={strokeWidth}
          vectorEffect="non-scaling-stroke"
        />
      ) : shape === "document" ? (
        <path
          d="M 1,1 L 99,1 L 99,86 Q 75,74 50,86 T 1,86 Z"
          fill={fill}
          stroke={stroke}
          strokeWidth={strokeWidth}
          vectorEffect="non-scaling-stroke"
        />
      ) : shape === "database" ? (
        <>
          <path
            d="M 1,14 L 1,86 A 49,13 0 0 0 99,86 L 99,14 Z"
            fill={fill}
            stroke={stroke}
            strokeWidth={strokeWidth}
            vectorEffect="non-scaling-stroke"
          />
          <ellipse
            cx="50"
            cy="14"
            rx="49"
            ry="13"
            fill={fill}
            stroke={stroke}
            strokeWidth={strokeWidth}
            vectorEffect="non-scaling-stroke"
          />
        </>
      ) : null}
    </svg>
  )
}

export const TextNode = React.memo(function TextNode({ id, data, selected }: NodeProps) {
  const { t } = useTranslation()
  const d = data as TextNodeData
  const { updateNodeData, onOpenNote, isLocked, connectorMode } = useCanvasCtx()
  const [editing, setEditing] = React.useState(false)
  const accent = colorToCss(d.color)
  const textColor = colorToCss(d.textColor)
  const textAlign = d.textAlign ?? "left"
  const verticalAlign = d.verticalAlign ?? "middle"
  const isBold = d.fontWeight === "bold"
  const shape: CanvasNodeShape = d.shape ?? "rectangle"
  const isSvgShape =
    shape === "diamond" || shape === "parallelogram" || shape === "document" || shape === "database"
  const html = React.useMemo(() => renderCardHtml(d.text ?? ""), [d.text])

  const alignClass =
    textAlign === "center" ? "text-center" : textAlign === "right" ? "text-right" : "text-left"
  const vAlignClass =
    verticalAlign === "middle" ? "my-auto" : verticalAlign === "bottom" ? "mt-auto" : "mb-auto"

  const handleTextareaKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Escape") {
      e.preventDefault()
      setEditing(false)
      return
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "b") {
      e.preventDefault()
      const el = e.currentTarget
      const start = el.selectionStart
      const end = el.selectionEnd
      const val = d.text ?? ""
      const selectedText = val.slice(start, end)
      let nextVal: string
      let nextStart: number
      let nextEnd: number
      if (
        selectedText.startsWith("**") &&
        selectedText.endsWith("**") &&
        selectedText.length >= 4
      ) {
        nextVal = val.slice(0, start) + selectedText.slice(2, -2) + val.slice(end)
        nextStart = start
        nextEnd = end - 4
      } else {
        nextVal = val.slice(0, start) + `**${selectedText}**` + val.slice(end)
        nextStart = start + 2
        nextEnd = end + 2
      }
      updateNodeData(id, { text: nextVal })
      requestAnimationFrame(() => {
        el.setSelectionRange(nextStart, nextEnd)
      })
    }
  }

  const shapeRadiusClass =
    shape === "pill" ? "rounded-full" : shape === "circle" ? "rounded-[50%]" : "rounded-lg"
  const shapePaddingClass =
    shape === "diamond"
      ? "px-7 py-5"
      : shape === "parallelogram"
        ? "px-6 py-2"
        : shape === "predefined-process"
          ? "px-5 py-2"
          : shape === "database"
            ? "px-3 pt-6 pb-3"
            : shape === "document"
              ? "px-3 pt-2 pb-5"
              : "px-3 py-2"

  return (
    <div
      className={cn(
        "group relative flex h-full w-full flex-col text-fg transition-shadow duration-150",
        isSvgShape
          ? "overflow-visible bg-transparent"
          : cn(
              "overflow-visible border-[1.5px] bg-surface-raised shadow-1",
              shapeRadiusClass,
              selected
                ? "border-2 border-accent shadow-2"
                : accent
                  ? "border-2 hover:shadow-2"
                  : "border-fg/35 hover:border-fg/55 hover:shadow-2",
            ),
      )}
      style={isSvgShape ? undefined : cardColorStyle(accent, selected)}
      onDoubleClick={(e) => {
        e.stopPropagation()
        if (!isLocked) setEditing(true)
      }}
    >
      {isSvgShape ? <CardSvgShape shape={shape} accent={accent} selected={selected} /> : null}
      {shape === "predefined-process" ? (
        <>
          <div className="pointer-events-none absolute inset-y-0 left-3 w-px bg-fg/35" />
          <div className="pointer-events-none absolute inset-y-0 right-3 w-px bg-fg/35" />
        </>
      ) : null}
      <NodeResizer
        minWidth={140}
        minHeight={80}
        isVisible={!isLocked && !!selected}
        lineClassName="border-transparent!"
        handleClassName="size-3! bg-transparent! border-transparent! opacity-0!"
      />
      <SideHandles disabled={isLocked} forceVisible={connectorMode} />
      {editing ? (
        <textarea
          autoFocus
          value={d.text ?? ""}
          placeholder={t("canvas.textPlaceholder")}
          className={cn(
            "nodrag nowheel relative z-10 h-full w-full resize-none bg-transparent text-sm text-fg outline-hidden placeholder:text-fg-muted font-sans leading-relaxed",
            shapePaddingClass,
            alignClass,
            isBold && "font-bold",
          )}
          style={textColor ? userColorStyle({ color: textColor }) : undefined}
          onChange={(e) => updateNodeData(id, { text: e.target.value })}
          onBlur={() => setEditing(false)}
          onKeyDown={handleTextareaKeyDown}
        />
      ) : html ? (
        <div
          className={cn(
            "relative z-10 flex h-full w-full flex-col overflow-auto",
            shapePaddingClass,
            selected && "nowheel",
          )}
        >
          <div
            className={cn(
              "canvas-md w-full text-sm leading-relaxed text-fg",
              alignClass,
              vAlignClass,
              isBold && "font-bold",
            )}
            style={textColor ? userColorStyle({ color: textColor }) : undefined}
            dangerouslySetInnerHTML={{ __html: html }}
            onClick={(e) => {
              const el = (e.target as HTMLElement).closest("[data-wikilink]") as HTMLElement | null
              if (el) {
                e.stopPropagation()
                onOpenNote?.(el.getAttribute("data-wikilink") ?? "")
              }
            }}
          />
        </div>
      ) : (
        <div className="flex h-full w-full items-center justify-center p-3 text-xs text-fg-muted">
          {t("canvas.doubleClickText")}
        </div>
      )}
    </div>
  )
})

export const FileNode = React.memo(function FileNode({ data, selected }: NodeProps) {
  const { t } = useTranslation()
  const d = data as FileNodeData
  const { vault, onOpenNote, isLocked, connectorMode } = useCanvasCtx()
  const accent = colorToCss(d.color)
  const file = d.file ?? ""
  const title = file ? pathStem(file) : ""
  const isImage = IMAGE_RE.test(file)
  const isSketch = isSketchPath(file)
  const [imgUrl, setImgUrl] = React.useState<string | null>(null)

  // Asynchronous note preview state
  const [previewState, setPreviewState] = React.useState<{
    loading: boolean
    exists: boolean
    html: string
  }>({
    loading: !isImage && !isSketch && !!file,
    exists: true,
    html: "",
  })

  // Lookup note icon override
  const iconOverride = useViewStateStore(
    (s) => s.iconOverrides[file] ?? s.iconOverrides[title] ?? undefined,
  )

  React.useEffect(() => {
    let cancelled = false
    if (isImage && file) {
      const abs = resolveVaultFilePath(file, vault)
      toAssetUrl(abs).then((u) => {
        if (!cancelled) setImgUrl(u)
      })
    } else {
      setImgUrl(null)
    }
    return () => {
      cancelled = true
    }
  }, [file, isImage, vault])

  // Read note preview text safely via storage
  React.useEffect(() => {
    if (isImage || isSketch || !file) {
      setPreviewState({ loading: false, exists: true, html: "" })
      return
    }

    let cancelled = false
    const abs = resolveVaultFilePath(file, vault)

    readFile(abs)
      .then((raw) => {
        if (cancelled) return
        // Strip YAML frontmatter
        const body = raw.replace(/^---[\s\S]*?---\n?/u, "").trim()
        // Take first ~250 characters for clean preview
        const truncated = body.length > 250 ? body.slice(0, 250) + "…" : body
        const rendered = renderCardHtml(truncated)
        setPreviewState({ loading: false, exists: true, html: rendered })
      })
      .catch(() => {
        if (cancelled) return
        setPreviewState({ loading: false, exists: false, html: "" })
      })

    return () => {
      cancelled = true
    }
  }, [file, isImage, isSketch, vault])

  const handleOpen = (e?: React.MouseEvent) => {
    e?.stopPropagation()
    if (!isImage && file && previewState.exists) {
      onOpenNote?.(file)
    }
  }

  return (
    <div
      className={cn(
        "group relative flex h-full w-full flex-col overflow-visible rounded-lg border-[1.5px] bg-surface-raised text-fg shadow-1 transition-shadow duration-150",
        selected
          ? "border-2 border-accent shadow-2"
          : accent
            ? "border-2 hover:shadow-2"
            : "border-fg/35 hover:border-fg/55 hover:shadow-2",
        !previewState.exists && "border-danger/40 bg-danger/5",
      )}
      style={cardColorStyle(accent, selected)}
      onDoubleClick={handleOpen}
      title={file}
    >
      <NodeResizer
        minWidth={160}
        minHeight={100}
        isVisible={!isLocked && !!selected}
        lineClassName="border-transparent!"
        handleClassName="size-3! bg-transparent! border-transparent! opacity-0!"
      />
      <SideHandles disabled={isLocked} forceVisible={connectorMode} />

      {isImage ? (
        imgUrl ? (
          <div className="flex h-full w-full flex-col overflow-hidden">
            <div className="flex items-center justify-between border-b border-line/60 bg-surface-sunken/40 px-2 py-1 text-2xs text-fg-muted">
              <span className="truncate">{title}</span>
              <ImageIcon className="size-3.5 shrink-0" />
            </div>
            <div className="flex flex-1 items-center justify-center overflow-hidden p-1">
              <img
                src={imgUrl}
                alt={title}
                className="h-full w-full object-contain"
                draggable={false}
              />
            </div>
          </div>
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 p-3 text-center text-fg-muted">
            <ImageIcon className="size-6" />
            <span className="truncate text-xs">{title}</span>
          </div>
        )
      ) : (
        <div className="flex h-full w-full flex-col overflow-hidden rounded-[inherit]">
          {/* Note Card Header */}
          <div
            className="flex items-center justify-between border-b border-line/50 bg-surface-sunken/30 px-3 py-1.5"
            style={cardHeaderColorStyle(accent)}
          >
            <div className="flex min-w-0 items-center gap-1.5">
              {previewState.exists ? (
                isSketch ? (
                  <Paintbrush className="size-3.5 shrink-0 text-accent" />
                ) : iconOverride ? (
                  <TreeIcon icon={iconOverride} className="size-3.5 shrink-0" />
                ) : (
                  <FileText className="size-3.5 shrink-0 text-accent" />
                )
              ) : (
                <FileX className="size-3.5 shrink-0 text-danger" />
              )}
              <span
                className={cn(
                  "truncate text-xs font-semibold",
                  !previewState.exists && "text-fg-muted line-through",
                )}
              >
                {title || t("canvas.noteNotSelected")}
              </span>
            </div>

            {file && previewState.exists ? (
              <IconButton
                size="icon-xs"
                type="button"
                onClick={handleOpen}
                label={t("canvas.openNote")}
                className="rounded p-0.5 text-fg-muted hover:bg-surface-hover hover:text-fg size-auto"
              >
                <SquareArrowOutUpRight className="size-3" />
              </IconButton>
            ) : null}
          </div>

          {/* Note Card Content Preview */}
          <div className="flex-1 overflow-hidden p-3">
            {!previewState.exists ? (
              <div className="flex h-full flex-col items-center justify-center gap-1 text-center text-xs text-danger">
                <FileX className="size-5" />
                <span className="font-medium">{t("canvas.fileNotFound")}</span>
                <span className="truncate max-w-[90%] text-3xs text-fg-muted">{file}</span>
              </div>
            ) : isSketch ? (
              <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-fg-muted">
                <div className="flex size-10 items-center justify-center rounded-xl bg-surface-sunken/60 text-accent">
                  <Paintbrush className="size-5" />
                </div>
                <span className="text-xs font-medium text-fg">{title}</span>
                <span className="text-3xs text-fg-muted">{t("canvas.doubleClickOpen")}</span>
              </div>
            ) : previewState.loading ? (
              <div className="flex h-full items-center justify-center text-xs text-fg-muted">
                {t("canvas.loadingNote")}
              </div>
            ) : previewState.html ? (
              <div
                className="canvas-md h-full w-full overflow-hidden text-xs leading-relaxed text-fg-muted"
                dangerouslySetInnerHTML={{ __html: previewState.html }}
              />
            ) : (
              <div className="flex h-full items-center justify-center text-xs text-fg-muted">
                {file ? t("canvas.doubleClickOpen") : t("canvas.noteNotSelected")}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
})

/** Read-only placeholder for a node type this app does not know; it can be moved and resized, not edited. */
export const UnknownNode = React.memo(function UnknownNode({ data, selected }: NodeProps) {
  const { t } = useTranslation()
  const d = data as UnknownNodeData
  const { isLocked } = useCanvasCtx()
  return (
    <div
      className={cn(
        "relative flex h-full w-full flex-col items-center justify-center gap-1 overflow-hidden rounded-xl border border-dashed bg-surface-sunken/20 p-3 text-center",
        selected ? "border-accent/60 ring-2 ring-accent/40" : "border-line/80",
      )}
      data-testid="canvas-unknown-node"
    >
      <NodeResizer
        minWidth={140}
        minHeight={80}
        isVisible={!isLocked && !!selected}
        lineClassName="border-transparent!"
        handleClassName="size-3! bg-transparent! border-transparent! opacity-0!"
      />
      <div className="text-sm font-medium text-fg">
        {t("canvas.unknownNodeTitle", { type: d.originalType })}
      </div>
      <div className="text-xs text-fg-muted">{t("canvas.unknownNodeHint")}</div>
    </div>
  )
})

export const GroupNode = React.memo(function GroupNode({ id, data, selected }: NodeProps) {
  const { t } = useTranslation()
  const d = data as GroupNodeData & { __collapsed?: boolean }
  const { updateNodeData, toggleGroupCollapse, isLocked, connectorMode } = useCanvasCtx()
  const [editing, setEditing] = React.useState(false)
  const customAccent = colorToCss(d.color)
  const collapsed = Boolean(d.__collapsed)
  const zoom = useCanvasZoom()
  const labelScale = zoom < 1 ? Math.min(2.3, 1 / Math.pow(Math.max(0.2, zoom), 0.72)) : 1

  const headerContent = (
    <div
      className={cn(
        "pointer-events-auto z-10 flex items-center gap-1 whitespace-nowrap",
        collapsed ? "absolute left-0 top-1/2" : "absolute left-0 max-w-full",
      )}
      style={
        collapsed
          ? {
              transform: `translateY(-50%) scale(${labelScale})`,
              transformOrigin: "left center",
            }
          : {
              bottom: `calc(100% + ${Math.round(6 * labelScale)}px)`,
              transform: labelScale !== 1 ? `scale(${labelScale})` : undefined,
              transformOrigin: "bottom left",
            }
      }
    >
      <IconButton
        variant={null}
        size="icon-xs"
        type="button"
        label={collapsed ? t("canvas.expandGroup") : t("canvas.collapseGroup")}
        onClick={(e) => {
          e.stopPropagation()
          toggleGroupCollapse?.(id)
        }}
        className="nodrag size-5 shrink-0 rounded-md bg-surface-raised/90 text-fg-muted hover:bg-surface-hover hover:text-fg"
      >
        {collapsed ? <CirclePlus className="size-3.5" /> : <CircleMinus className="size-3.5" />}
      </IconButton>
      {editing ? (
        <input
          autoFocus
          value={d.label ?? ""}
          placeholder={t("canvas.groupPlaceholder")}
          className="nodrag rounded-md border border-line bg-surface-raised px-2 py-0.5 text-xs font-semibold text-fg outline-hidden ring-1 ring-focus shadow-1"
          onChange={(e) => updateNodeData(id, { label: e.target.value })}
          onBlur={() => setEditing(false)}
          onKeyDown={(e) => {
            if (isEnterKey(e) || e.key === "Escape") {
              e.preventDefault()
              setEditing(false)
            }
          }}
        />
      ) : (
        <span
          className={cn(
            "inline-flex max-w-full items-center truncate rounded-md px-2 py-0.5 text-xs font-semibold leading-tight tracking-tight shadow-1",
            customAccent ? "text-surface" : "border border-line/70 bg-surface-raised text-fg",
          )}
          style={
            customAccent
              ? userColorStyle({
                  backgroundColor: `color-mix(in srgb, ${customAccent} 82%, var(--color-surface-raised))`,
                })
              : undefined
          }
        >
          {d.label || t("canvas.groupFallback")}
        </span>
      )}
    </div>
  )

  return (
    <div
      className={cn(
        "group relative flex h-full w-full flex-col rounded-lg border transition-colors duration-150",
        collapsed
          ? "border-transparent bg-transparent"
          : selected
            ? "border-2 border-accent"
            : customAccent
              ? "border-2"
              : "border-[1.5px] border-fg/35 bg-surface-sunken/15",
      )}
      style={
        !collapsed && customAccent
          ? userColorStyle({
              ...(selected
                ? {}
                : { borderColor: `color-mix(in srgb, ${customAccent} 62%, transparent)` }),
              backgroundColor: `color-mix(in srgb, ${customAccent} 6%, transparent)`,
            })
          : undefined
      }
      onDoubleClick={(e) => {
        e.stopPropagation()
        if (!isLocked) setEditing(true)
      }}
    >
      <NodeResizer
        minWidth={180}
        minHeight={140}
        isVisible={!isLocked && !collapsed && !!selected}
        lineClassName="border-transparent!"
        handleClassName="size-3! bg-transparent! border-transparent! opacity-0!"
      />
      <SideHandles disabled={isLocked} forceVisible={connectorMode} />
      {headerContent}
    </div>
  )
})
