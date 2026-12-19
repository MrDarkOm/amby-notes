"use client"

import * as React from "react"
import { useTranslation } from "react-i18next"
import { useTheme } from "next-themes"
import {
  ReactFlow,
  ReactFlowProvider,
  Background,
  BackgroundVariant,
  SelectionMode,
  useReactFlow,
  useViewport,
  type FinalConnectionState,
  type Node,
  type NodeChangeset,
} from "@xyflow/react"
import "@xyflow/react/dist/style.css"

import { CANVAS_UI_THEME_COLORS } from "@/themes"
import { CanvasCtx, CanvasZoomCtx, type CanvasCtxValue } from "./canvas-context"
import { TextNode, FileNode, GroupNode, UnknownNode } from "./canvas-nodes"
import { CanvasEdge } from "./canvas-edges"
import {
  CanvasObjectsToolbar,
  CanvasAreaControls,
  CanvasSelectionBar,
  CanvasContextMenu,
  MenuItem,
  type MenuState,
} from "./canvas-toolbar"
import { CanvasMinimapPanel } from "./canvas-minimap-panel"
import { CanvasNotePickerModal } from "./canvas-note-picker-modal"
import {
  createSketchFile,
  importAsset,
  importAssetBytes,
  isTauri,
  pickAssetFile,
} from "@/lib/storage"
import { extFromMime, toRelativeVaultPath } from "./canvas-markdown"
import { useCanvasDocument } from "./use-canvas-document"
import { useCanvasDnd } from "./use-canvas-dnd"
import { getNodeRect, snapPosition } from "./canvas-alignment"
import {
  createProcessTemplate,
  createTopicMapTemplate,
  createProjectOverviewTemplate,
} from "./canvas-templates"
import { CanvasMermaidDialog } from "./canvas-mermaid-dialog"
import type {
  CanvasEdgeData,
  CanvasFlowNode,
  CanvasFontWeight,
  CanvasNodeShape,
  CanvasTextAlign,
  CanvasVerticalAlign,
  TextNodeData,
} from "@/lib/canvas-format"
import type { Edge } from "@xyflow/react"
import type { TreeItem } from "../tree/tree-types"

const NODE_TYPES = {
  text: TextNode,
  file: FileNode,
  group: GroupNode,
  unknown: UnknownNode,
}

const EDGE_TYPES = {
  canvasEdge: CanvasEdge,
}

function CanvasZoomProvider({ children }: { children: React.ReactNode }) {
  const { zoom } = useViewport()
  const quantizedZoom = zoom < 1 ? Math.round(zoom * 40) / 40 : 1
  return <CanvasZoomCtx.Provider value={quantizedZoom}>{children}</CanvasZoomCtx.Provider>
}

function ConnectPreviewOverlay({
  connectDropMenu,
  containerRect,
}: {
  connectDropMenu: { x: number; y: number; fromFlow: { x: number; y: number } }
  containerRect: { left: number; top: number }
}) {
  const viewport = useViewport()
  const x1 = connectDropMenu.fromFlow.x * viewport.zoom + viewport.x
  const y1 = connectDropMenu.fromFlow.y * viewport.zoom + viewport.y
  const x2 = connectDropMenu.x - containerRect.left
  const y2 = connectDropMenu.y - containerRect.top
  const dx = Math.abs(x2 - x1) * 0.45
  const d = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`
  return (
    <svg className="pointer-events-none absolute inset-0 z-20 h-full w-full overflow-visible">
      <defs>
        <marker
          id="amby-connect-drop-arrow"
          viewBox="0 0 12 12"
          refX="10"
          refY="6"
          markerWidth="7"
          markerHeight="7"
          orient="auto"
        >
          <polygon points="1,1.5 11,6 1,10.5" fill="var(--color-fg-muted)" />
        </marker>
      </defs>
      <path
        d={d}
        fill="none"
        stroke="var(--color-fg-muted)"
        strokeWidth={2}
        markerEnd="url(#amby-connect-drop-arrow)"
      />
    </svg>
  )
}

function SelectionBarWithViewport({
  containerSize,
  allNodes,
  selectedNodes,
  selectedEdges,
  barProps,
}: {
  containerSize: { width: number; height: number }
  allNodes: CanvasFlowNode[]
  selectedNodes: CanvasFlowNode[]
  selectedEdges: Edge[]
  barProps: Omit<React.ComponentProps<typeof CanvasSelectionBar>, "anchor">
}) {
  const viewport = useViewport()
  const anchor = React.useMemo<{
    x: number
    y: number
    popoverSide: "top" | "bottom"
  } | null>(() => {
    if (containerSize.width === 0 || (selectedNodes.length === 0 && selectedEdges.length === 0)) {
      return null
    }
    const pad = 16
    const barH = 44
    const bottomSafe = 68
    const halfW = 160

    let topY: number
    let bottomY: number
    let centerX: number

    if (selectedNodes.length > 0) {
      let minX = Infinity
      let minY = Infinity
      let maxX = -Infinity
      let maxY = -Infinity
      for (const n of selectedNodes) {
        const r = getNodeRect(n)
        minX = Math.min(minX, r.x)
        minY = Math.min(minY, r.y)
        maxX = Math.max(maxX, r.x + r.width)
        maxY = Math.max(maxY, r.y + r.height)
      }
      centerX = ((minX + maxX) / 2) * viewport.zoom + viewport.x
      topY = minY * viewport.zoom + viewport.y
      bottomY = maxY * viewport.zoom + viewport.y
    } else {
      const edge = selectedEdges[0]
      const src = allNodes.find((n) => n.id === edge.source)
      const tgt = allNodes.find((n) => n.id === edge.target)
      if (!src || !tgt) return null
      const sr = getNodeRect(src)
      const tr = getNodeRect(tgt)
      const handlePoint = (
        r: { x: number; y: number; width: number; height: number },
        handleId?: string | null,
      ) => {
        if (handleId?.endsWith("left")) return { x: r.x, y: r.y + r.height / 2 }
        if (handleId?.endsWith("right")) return { x: r.x + r.width, y: r.y + r.height / 2 }
        if (handleId?.endsWith("top")) return { x: r.x + r.width / 2, y: r.y }
        if (handleId?.endsWith("bottom")) return { x: r.x + r.width / 2, y: r.y + r.height }
        return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
      }
      const sp = handlePoint(sr, edge.sourceHandle)
      const tp = handlePoint(tr, edge.targetHandle)
      const midFlowX = (sp.x + tp.x) / 2
      const midFlowY = (sp.y + tp.y) / 2
      centerX = midFlowX * viewport.zoom + viewport.x
      topY = midFlowY * viewport.zoom + viewport.y
      bottomY = topY
    }

    const minCenterX = Math.min(containerSize.width / 2, pad + halfW)
    const maxCenterX = Math.max(containerSize.width / 2, containerSize.width - pad - halfW)
    const x = Math.min(maxCenterX, Math.max(minCenterX, centerX))

    const aboveY = topY - barH - 12
    const belowY = bottomY + 12
    const maxY = Math.max(pad, containerSize.height - barH - bottomSafe)

    let y: number
    if (aboveY >= pad && aboveY <= maxY) {
      y = aboveY
    } else if (belowY >= pad && belowY <= maxY) {
      y = belowY
    } else {
      y = Math.min(maxY, Math.max(pad, aboveY))
    }

    return {
      x: Math.round(x),
      y: Math.round(y),
      popoverSide: y < 140 ? "bottom" : "top",
    }
  }, [
    allNodes,
    containerSize.height,
    containerSize.width,
    selectedEdges,
    selectedNodes,
    viewport.x,
    viewport.y,
    viewport.zoom,
  ])

  return <CanvasSelectionBar {...barProps} anchor={anchor} />
}

export interface CanvasEditorProps {
  value: string
  onChange: (json: string) => void
  onLocalEdit?: () => void
  vault: string | null
  notePath?: string
  onOpenNote?: (file: string) => void
  treeItems?: TreeItem[]
  isLocked?: boolean
  onToggleLock?: () => void
}

function CanvasEditorInner({
  value,
  onChange,
  onLocalEdit,
  vault,
  notePath,
  onOpenNote,
  treeItems,
  isLocked: propIsLocked,
  onToggleLock,
}: CanvasEditorProps) {
  const { t } = useTranslation()
  const { resolvedTheme } = useTheme()
  const themeMode = resolvedTheme === "dark" ? "dark" : "light"
  const themeColors = CANVAS_UI_THEME_COLORS[themeMode]

  const wrapRef = React.useRef<HTMLDivElement>(null)
  const fileInputRef = React.useRef<HTMLInputElement>(null)
  const rf = useReactFlow()
  const [containerSize, setContainerSize] = React.useState({ width: 0, height: 0 })
  const [isInteracting, setIsInteracting] = React.useState(false)
  const isInteractingRef = React.useRef(false)
  const dragOtherRectsRef = React.useRef<ReturnType<typeof getNodeRect>[]>([])

  React.useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const update = () => {
      setContainerSize((prev) =>
        prev.width === el.clientWidth && prev.height === el.clientHeight
          ? prev
          : { width: el.clientWidth, height: el.clientHeight },
      )
    }
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const [mode, setMode] = React.useState<"select" | "hand">("select")
  const [connectorActive, setConnectorActive] = React.useState(false)
  const [connectorSourceId, setConnectorSourceId] = React.useState<string | null>(null)
  const [internalLocked, setInternalLocked] = React.useState(false)
  const isLocked = propIsLocked !== undefined ? propIsLocked : internalLocked
  const handleToggleLock = onToggleLock ?? (() => setInternalLocked((prev) => !prev))
  const [snapGrid, setSnapGrid] = React.useState(false)
  const [snapGuides, setSnapGuides] = React.useState(true)
  const [bgVariant, setBgVariant] = React.useState<BackgroundVariant | "none">(
    BackgroundVariant.Dots,
  )
  const [isSpaceDown, setIsSpaceDown] = React.useState(false)
  const spaceDownRef = React.useRef(false)
  const [menu, setMenu] = React.useState<MenuState | null>(null)
  const [connectDropMenu, setConnectDropMenu] = React.useState<{
    x: number
    y: number
    flow: { x: number; y: number }
    fromFlow: { x: number; y: number }
    fromNodeId: string
    fromHandleId: string | null
  } | null>(null)
  const pendingConnectNoteRef = React.useRef<{
    flow: { x: number; y: number }
    fromNodeId: string
    fromHandleId: string | null
  } | null>(null)
  const [mermaidOpen, setMermaidOpen] = React.useState(false)
  const [notePickerOpen, setNotePickerOpen] = React.useState(false)
  const [minimapOpen, setMinimapOpen] = React.useState<boolean>(() => {
    try {
      if (notePath) {
        const stored = localStorage.getItem(`amby:canvas:minimap:${notePath}`)
        if (stored !== null) return stored === "true"
      }
      const globalStored = localStorage.getItem("amby:canvas:minimap")
      if (globalStored !== null) return globalStored === "true"
    } catch {
      /* ignore */
    }
    return true
  })

  const handleToggleMinimap = React.useCallback(() => {
    setMinimapOpen((prev) => {
      const next = !prev
      try {
        if (notePath) {
          localStorage.setItem(`amby:canvas:minimap:${notePath}`, String(next))
        }
        localStorage.setItem("amby:canvas:minimap", String(next))
      } catch {
        /* ignore */
      }
      return next
    })
  }, [notePath])

  // Alignment guide lines state
  const [guideLines, setGuideLines] = React.useState<{
    vertical: number | null
    horizontal: number | null
  }>({ vertical: null, horizontal: null })

  const doc = useCanvasDocument({ value, onChange, onLocalEdit, wrapRef })

  useCanvasDnd({
    vault,
    notePath,
    rf,
    wrapRef,
    addNode: doc.addNode,
  })

  const ctx = React.useMemo<CanvasCtxValue>(
    () => ({
      vault,
      onOpenNote,
      updateNodeData: doc.updateNodeData,
      setEdgeLabel: doc.setEdgeLabel,
      toggleGroupCollapse: doc.toggleGroupCollapse,
      isLocked,
      connectorMode: connectorActive,
    }),
    [
      vault,
      onOpenNote,
      doc.updateNodeData,
      doc.setEdgeLabel,
      doc.toggleGroupCollapse,
      isLocked,
      connectorActive,
    ],
  )

  // Spacebar pan, mode hotkeys, and escape handler.
  // Uses capture phase and suppresses repeated keydown + keyup so holding Space
  // never flickers or triggers a focused toolbar/header button (e.g. the "..." menu).
  React.useEffect(() => {
    const isInteractiveOverlay = (target: HTMLElement | null): boolean =>
      Boolean(
        target?.closest(
          '[role="menu"], [role="dialog"], [role="listbox"], [data-radix-popper-content-wrapper]',
        ),
      )

    const isCanvasVisible = (): boolean => {
      const el = wrapRef.current
      if (!el || el.getClientRects().length === 0) return false
      return !el.closest('[aria-hidden="true"]')
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (!isCanvasVisible()) return
      const target = e.target as HTMLElement | null
      const tag = target?.tagName
      const isEditable =
        target?.isContentEditable || tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT"
      if (isEditable || isInteractiveOverlay(target)) return

      if (e.code === "Space" && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault()
        e.stopPropagation()
        if (document.activeElement instanceof HTMLButtonElement) {
          document.activeElement.blur()
        }
        if (!spaceDownRef.current) {
          spaceDownRef.current = true
          setIsSpaceDown(true)
        }
        return
      }

      if (e.repeat) return

      if (e.key.toLowerCase() === "v" && !e.metaKey && !e.ctrlKey && !e.altKey) {
        setMode("select")
        setConnectorActive(false)
        setConnectorSourceId(null)
      } else if (e.key.toLowerCase() === "h" && !e.metaKey && !e.ctrlKey && !e.altKey) {
        setMode("hand")
        setConnectorActive(false)
        setConnectorSourceId(null)
      } else if (e.key === "Escape") {
        setConnectorActive(false)
        setConnectorSourceId(null)
      }
    }

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space" && spaceDownRef.current) {
        e.preventDefault()
        e.stopPropagation()
        spaceDownRef.current = false
        setIsSpaceDown(false)
      }
    }

    const onBlur = () => {
      if (spaceDownRef.current) {
        spaceDownRef.current = false
        setIsSpaceDown(false)
      }
    }

    window.addEventListener("keydown", onKeyDown, true)
    window.addEventListener("keyup", onKeyUp, true)
    window.addEventListener("blur", onBlur)
    return () => {
      window.removeEventListener("keydown", onKeyDown, true)
      window.removeEventListener("keyup", onKeyUp, true)
      window.removeEventListener("blur", onBlur)
    }
  }, [])

  // macOS WKWebView trackpad pinch-to-zoom support.
  // WebKit dispatches `gesturestart`/`gesturechange`/`gestureend` for trackpad pinch gestures
  // instead of ctrl+wheel events, so React Flow's wheel handler misses them unless bridged here.
  React.useEffect(() => {
    const wrap = wrapRef.current
    if (!wrap) return

    interface WebKitGestureEvent extends UIEvent {
      scale: number
      clientX: number
      clientY: number
    }

    let initialZoom: number | null = null
    let pendingScale = 1
    let pendingX = 0
    let pendingY = 0
    let gestureRaf: number | null = null

    const applyGestureZoom = () => {
      gestureRaf = null
      if (initialZoom === null) return
      const rect = wrap.getBoundingClientRect()
      const cur = rf.getViewport()
      const nextZoom = Math.min(4, Math.max(0.05, initialZoom * pendingScale))
      const px = pendingX - rect.left
      const py = pendingY - rect.top
      const ratio = nextZoom / cur.zoom
      const nextX = px - (px - cur.x) * ratio
      const nextY = py - (py - cur.y) * ratio
      void rf.setViewport({ x: nextX, y: nextY, zoom: nextZoom })
    }

    const onGestureStart = (rawEvent: Event) => {
      const e = rawEvent as WebKitGestureEvent
      e.preventDefault()
      e.stopPropagation()
      initialZoom = rf.getViewport().zoom
      pendingScale = e.scale || 1
      pendingX = e.clientX
      pendingY = e.clientY
    }

    const onGestureChange = (rawEvent: Event) => {
      if (initialZoom === null) return
      const e = rawEvent as WebKitGestureEvent
      e.preventDefault()
      e.stopPropagation()
      pendingScale = e.scale || 1
      pendingX = e.clientX
      pendingY = e.clientY
      if (gestureRaf === null) {
        gestureRaf = requestAnimationFrame(applyGestureZoom)
      }
    }

    const onGestureEnd = (rawEvent: Event) => {
      if (initialZoom === null) return
      const e = rawEvent as WebKitGestureEvent
      e.preventDefault()
      e.stopPropagation()
      initialZoom = null
    }

    wrap.addEventListener("gesturestart", onGestureStart, { passive: false })
    wrap.addEventListener("gesturechange", onGestureChange, { passive: false })
    wrap.addEventListener("gestureend", onGestureEnd, { passive: false })

    return () => {
      wrap.removeEventListener("gesturestart", onGestureStart)
      wrap.removeEventListener("gesturechange", onGestureChange)
      wrap.removeEventListener("gestureend", onGestureEnd)
      if (gestureRaf !== null) cancelAnimationFrame(gestureRaf)
    }
  }, [rf])

  const effectiveMode = isSpaceDown ? "hand" : mode

  const openMenu = (e: React.MouseEvent, kind: MenuState["kind"], targetId?: string) => {
    e.preventDefault()
    if (isLocked) return
    setMenu({
      x: e.clientX,
      y: e.clientY,
      kind,
      targetId,
      flow: rf.screenToFlowPosition({ x: e.clientX, y: e.clientY }),
    })
  }

  const closeMenu = () => {
    setMenu(null)
    setConnectDropMenu(null)
  }

  const oppositeTargetHandle = (sourceHandleId: string | null): string => {
    if (sourceHandleId?.endsWith("right")) return "t-left"
    if (sourceHandleId?.endsWith("left")) return "t-right"
    if (sourceHandleId?.endsWith("top")) return "t-bottom"
    if (sourceHandleId?.endsWith("bottom")) return "t-top"
    return "t-left"
  }

  const handleConnectEnd = (
    event: MouseEvent | TouchEvent,
    connectionState: FinalConnectionState,
  ) => {
    if (isLocked || connectionState.isValid || !connectionState.fromNode) return
    const point = "changedTouches" in event ? event.changedTouches[0] : event
    if (!point) return
    const flow = rf.screenToFlowPosition({ x: point.clientX, y: point.clientY })
    const fromFlow = connectionState.from ?? flow
    setConnectDropMenu({
      x: point.clientX,
      y: point.clientY,
      flow,
      fromFlow,
      fromNodeId: connectionState.fromNode.id,
      fromHandleId: connectionState.fromHandle?.id ?? null,
    })
  }

  // Connector toggle and node click connect handlers
  const handleToggleConnector = () => {
    const selected = doc.nodes.filter((n) => n.selected)
    if (selected.length === 2) {
      doc.onConnect({
        source: selected[0].id,
        target: selected[1].id,
        sourceHandle: null,
        targetHandle: null,
      })
      setConnectorActive(false)
      setConnectorSourceId(null)
      return
    }
    setConnectorActive((prev) => !prev)
    setConnectorSourceId(null)
  }

  const handleNodeClick = (_e: React.MouseEvent, node: Node) => {
    if (!connectorActive || isLocked) return
    if (!connectorSourceId) {
      setConnectorSourceId(node.id)
    } else if (connectorSourceId !== node.id) {
      doc.onConnect({
        source: connectorSourceId,
        target: node.id,
        sourceHandle: null,
        targetHandle: null,
      })
      setConnectorSourceId(null)
    }
  }

  // Snapping on drag
  const onNodeDragStart = React.useCallback(
    (e: MouseEvent | TouchEvent, node: Node) => {
      if (!isInteractingRef.current) {
        isInteractingRef.current = true
        setIsInteracting(true)
      }
      doc.onNodeDragStart(e, node)
      if (snapGuides) {
        const all = rf.getNodes() as CanvasFlowNode[]
        dragOtherRectsRef.current = all.filter((n) => n.id !== node.id).map(getNodeRect)
      } else {
        dragOtherRectsRef.current = []
      }
    },
    [doc, rf, snapGuides],
  )

  const onNodeDrag = React.useCallback(
    (e: MouseEvent | TouchEvent, node: Node) => {
      if (isLocked) return
      doc.onNodeDrag(e, node)
      if (!snapGuides) {
        setGuideLines((prev) =>
          prev.vertical === null && prev.horizontal === null
            ? prev
            : { vertical: null, horizontal: null },
        )
        return
      }
      const activeRect = getNodeRect(node as CanvasFlowNode)
      const snap = snapPosition(activeRect, dragOtherRectsRef.current, 6)
      setGuideLines((prev) =>
        prev.vertical === snap.verticalLine && prev.horizontal === snap.horizontalLine
          ? prev
          : { vertical: snap.verticalLine, horizontal: snap.horizontalLine },
      )
    },
    [doc, isLocked, snapGuides],
  )

  const onNodeDragStop = React.useCallback(() => {
    dragOtherRectsRef.current = []
    if (isInteractingRef.current) {
      isInteractingRef.current = false
      setIsInteracting(false)
    }
    setGuideLines((prev) =>
      prev.vertical === null && prev.horizontal === null
        ? prev
        : { vertical: null, horizontal: null },
    )
    doc.onNodeDragStop()
  }, [doc])

  const onSelectionDragStart = React.useCallback(() => {
    if (!isInteractingRef.current) {
      isInteractingRef.current = true
      setIsInteracting(true)
    }
  }, [])

  const onSelectionDragStop = React.useCallback(() => {
    if (isInteractingRef.current) {
      isInteractingRef.current = false
      setIsInteracting(false)
    }
    doc.onSelectionDragStop()
  }, [doc])

  const handleNodesChange = React.useCallback(
    (changes: NodeChangeset<CanvasFlowNode>) => {
      for (const ch of changes.toArray()) {
        if (ch.type === "dimensions") {
          if (ch.resizing === true && !isInteractingRef.current) {
            isInteractingRef.current = true
            setIsInteracting(true)
          } else if (ch.resizing === false && isInteractingRef.current) {
            isInteractingRef.current = false
            setIsInteracting(false)
          }
        }
      }
      doc.onNodesChange(changes)
    },
    [doc],
  )

  // Note picker select handler
  const handleSelectNote = (selectedPath: string) => {
    const pending = pendingConnectNoteRef.current
    pendingConnectNoteRef.current = null
    const pos = pending
      ? { x: pending.flow.x, y: pending.flow.y - 80 }
      : rf.screenToFlowPosition({
          x: window.innerWidth / 2,
          y: window.innerHeight / 2,
        })
    const relPath = toRelativeVaultPath(selectedPath, vault)
    const newId = doc.addNode("file", pos, { file: relPath })
    if (pending && newId) {
      doc.onConnect({
        source: pending.fromNodeId,
        target: newId,
        sourceHandle: pending.fromHandleId,
        targetHandle: oppositeTargetHandle(pending.fromHandleId),
      })
    }
  }

  // Brush / Sketch creation handler
  const handleAddBrush = async () => {
    const center = rf.screenToFlowPosition({
      x: window.innerWidth / 2,
      y: window.innerHeight / 2,
    })
    if (vault) {
      try {
        const title = t("canvas.sketchCardTitle") || "Sketch"
        const sketchPath = await createSketchFile(vault, null, title)
        const relPath = toRelativeVaultPath(sketchPath, vault)
        doc.addNode("file", center, { file: relPath })
        return
      } catch (err) {
        console.error("Failed to create sketch file for canvas:", err)
      }
    }
    doc.addNode("text", center, { text: `🎨 **${t("canvas.sketchCardTitle")}**` })
  }

  // Image upload / insert handler
  const handleAddImage = async () => {
    if (isTauri() && vault) {
      try {
        const picked = await pickAssetFile(true)
        if (!picked) return
        const imported = await importAsset(vault, notePath ?? "canvas.canvas", picked)
        if (imported?.relPath) {
          const center = rf.screenToFlowPosition({
            x: window.innerWidth / 2,
            y: window.innerHeight / 2,
          })
          doc.addNode("file", center, { file: imported.relPath })
        }
        return
      } catch (err) {
        console.error("Native asset pick failed, falling back to file input:", err)
      }
    }
    fileInputRef.current?.click()
  }

  const handleFileInputChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    try {
      const bytes = new Uint8Array(await file.arrayBuffer())
      const imported = await importAssetBytes(
        vault ?? "",
        notePath ?? "canvas.canvas",
        bytes,
        extFromMime(file.type),
      )
      if (imported?.relPath) {
        const center = rf.screenToFlowPosition({
          x: window.innerWidth / 2,
          y: window.innerHeight / 2,
        })
        doc.addNode("file", center, { file: imported.relPath })
      }
    } catch (err) {
      console.error("Failed to import image bytes:", err)
    } finally {
      e.target.value = ""
    }
  }

  // Templates handler
  const handleOpenTemplates = (kind: "process" | "topic" | "project") => {
    const center = rf.screenToFlowPosition({
      x: window.innerWidth / 2,
      y: window.innerHeight / 2,
    })
    let res: { nodes: CanvasFlowNode[]; edges: Edge[] }
    if (kind === "process") {
      res = createProcessTemplate(center, t)
    } else if (kind === "topic") {
      res = createTopicMapTemplate(center, t)
    } else {
      res = createProjectOverviewTemplate(center, t)
    }
    doc.addNodesAndEdges(res.nodes, res.edges)
  }

  // Selection counts
  const selectedNodes = doc.nodes.filter((n) => n.selected)
  const selectedTextNodes = selectedNodes.filter((n) => n.type === "text")
  const primaryTextData = selectedTextNodes[0]?.data as TextNodeData | undefined
  const selectedEdges = doc.edges.filter((e) => e.selected)

  const updateSelectedTextNodes = (
    patch: Partial<{
      textAlign: CanvasTextAlign | undefined
      verticalAlign: CanvasVerticalAlign | undefined
      fontWeight: CanvasFontWeight | undefined
      textColor: string | undefined
      shape: CanvasNodeShape | undefined
    }>,
  ) => {
    for (const n of selectedTextNodes) {
      doc.updateNodeData(n.id, patch)
    }
  }

  const guideViewport =
    guideLines.vertical !== null || guideLines.horizontal !== null ? rf.getViewport() : null
  const vScreenX =
    guideLines.vertical !== null && guideViewport
      ? guideLines.vertical * guideViewport.zoom + guideViewport.x
      : null
  const hScreenY =
    guideLines.horizontal !== null && guideViewport
      ? guideLines.horizontal * guideViewport.zoom + guideViewport.y
      : null

  return (
    <div
      ref={wrapRef}
      tabIndex={0}
      className={`amby-canvas-editor relative h-full w-full outline-hidden ${
        effectiveMode === "hand" ? "is-hand-mode" : ""
      }`}
    >
      <CanvasCtx.Provider value={ctx}>
        <CanvasZoomProvider>
          <ReactFlow<CanvasFlowNode, Edge>
            nodes={doc.nodes}
            edges={doc.edges}
            onNodesChange={handleNodesChange}
            onEdgesChange={doc.onEdgesChange}
            onConnect={doc.onConnect}
            onConnectEnd={handleConnectEnd}
            onReconnect={doc.onReconnect}
            defaultEdgeOptions={{ reconnectable: true }}
            onNodeDragStart={onNodeDragStart}
            onNodeDrag={onNodeDrag}
            onNodeDragStop={onNodeDragStop}
            onSelectionDragStart={onSelectionDragStart}
            onSelectionDragStop={onSelectionDragStop}
            nodeTypes={NODE_TYPES}
            edgeTypes={EDGE_TYPES}
            onlyRenderVisibleElements
            forceColorMode={themeMode}
            fitView
            minZoom={0.05}
            maxZoom={4}
            panActivationKeyCode={null}
            panOnDrag={effectiveMode === "hand" ? true : [1, 2]}
            panOnScroll
            panOnScrollSpeed={1}
            zoomOnScroll={false}
            zoomOnPinch
            zoomOnDoubleClick={false}
            zoomActivationKeyCode={null}
            selectionOnDrag={effectiveMode === "select"}
            selectionMode={SelectionMode.Partial}
            proOptions={{ hideAttribution: true }}
            deleteKeyCode={["Backspace", "Delete"]}
            multiSelectionKeyCode={["Meta", "Control", "Shift"]}
            selectNodesOnDrag={false}
            nodesDraggable={!isLocked}
            nodesConnectable={!isLocked}
            elementsSelectable={!isLocked}
            snapToGrid={snapGrid}
            snapGrid={[20, 20]}
            onNodeClick={handleNodeClick}
            onPaneClick={closeMenu}
            onPaneContextMenu={(e) => openMenu(e as React.MouseEvent, "pane")}
            onNodeContextMenu={(e, n) => openMenu(e, "node", n.id)}
            onEdgeContextMenu={(e, ed) => openMenu(e, "edge", ed.id)}
            className="bg-editor-bg"
          >
            {bgVariant !== "none" ? (
              <Background
                variant={bgVariant}
                gap={bgVariant === BackgroundVariant.Lines ? 24 : 20}
                size={bgVariant === BackgroundVariant.Cross ? 6 : 1}
                color={themeColors.backgroundDots}
              />
            ) : null}
          </ReactFlow>
        </CanvasZoomProvider>

        {/* Snapping guide lines overlay */}
        {(vScreenX !== null || hScreenY !== null) && containerSize.width > 0 ? (
          <svg className="pointer-events-none absolute inset-0 z-30 h-full w-full overflow-visible">
            {vScreenX !== null ? (
              <line
                x1={vScreenX}
                y1={0}
                x2={vScreenX}
                y2={containerSize.height}
                stroke={themeColors.guideLine}
                strokeWidth={1.5}
                strokeDasharray="4 4"
              />
            ) : null}
            {hScreenY !== null ? (
              <line
                x1={0}
                y1={hScreenY}
                x2={containerSize.width}
                y2={hScreenY}
                stroke={themeColors.guideLine}
                strokeWidth={1.5}
                strokeDasharray="4 4"
              />
            ) : null}
          </svg>
        ) : null}

        {/* Preview connector line kept visible while arrow-drop menu is open */}
        {connectDropMenu && wrapRef.current ? (
          <ConnectPreviewOverlay
            connectDropMenu={connectDropMenu}
            containerRect={wrapRef.current.getBoundingClientRect()}
          />
        ) : null}

        {/* Section 2: Objects / Creation Toolbar (Bottom-Left) */}
        {!isLocked ? (
          <CanvasObjectsToolbar
            mode={mode}
            onModeChange={(m) => {
              setMode(m)
              setConnectorActive(false)
              setConnectorSourceId(null)
            }}
            connectorActive={connectorActive}
            onToggleConnector={handleToggleConnector}
            onAddText={() => doc.addNode("text")}
            onAddNote={() => setNotePickerOpen(true)}
            onAddBrush={handleAddBrush}
            onAddImage={handleAddImage}
            onAddGroup={() => doc.addNode("group")}
            onOpenTemplates={handleOpenTemplates}
            onOpenMermaid={() => setMermaidOpen(true)}
            onAutoLayout={() => doc.autoLayout()}
          />
        ) : null}

        {/* Section 1: Area & Viewport Controls (Bottom-Right) */}
        <CanvasAreaControls
          canUndo={doc.canUndo}
          canRedo={doc.canRedo}
          onUndo={doc.undo}
          onRedo={doc.redo}
          onZoomIn={() => rf.zoomIn({ duration: 180 })}
          onZoomOut={() => rf.zoomOut({ duration: 180 })}
          onZoomReset={() => rf.zoomTo(1, { duration: 180 })}
          onFitView={() => rf.fitView({ padding: 0.2, duration: 220 })}
          isLocked={isLocked}
          onToggleLock={handleToggleLock}
          snapGrid={snapGrid}
          onSnapGridChange={setSnapGrid}
          snapGuides={snapGuides}
          onSnapGuidesChange={setSnapGuides}
          bgVariant={bgVariant}
          onBgVariantChange={setBgVariant}
        />

        {/* Section 3: Minimap Panel (Bottom-Right) */}
        <CanvasMinimapPanel
          maskColor={themeColors.minimapMask}
          nodeColor={themeColors.minimapNode}
          isOpen={minimapOpen}
          onToggle={handleToggleMinimap}
        />

        {/* Contextual Selection Action Bar */}
        {!isLocked && !isInteracting && (selectedNodes.length > 0 || selectedEdges.length > 0) ? (
          <SelectionBarWithViewport
            containerSize={containerSize}
            allNodes={doc.nodes}
            selectedNodes={selectedNodes}
            selectedEdges={selectedEdges}
            barProps={{
              selectedNodeCount: selectedNodes.length,
              selectedTextNodeCount: selectedTextNodes.length,
              selectedEdgeCount: selectedEdges.length,
              textAlign: primaryTextData?.textAlign ?? "left",
              verticalAlign: primaryTextData?.verticalAlign ?? "middle",
              fontWeight: primaryTextData?.fontWeight ?? "normal",
              textColor: primaryTextData?.textColor,
              nodeShape: primaryTextData?.shape ?? "rectangle",
              onSetNodeShape: (shape) =>
                updateSelectedTextNodes({ shape: shape === "rectangle" ? undefined : shape }),
              onSetTextAlign: (align) =>
                updateSelectedTextNodes({ textAlign: align === "left" ? undefined : align }),
              onSetVerticalAlign: (align) =>
                updateSelectedTextNodes({ verticalAlign: align === "middle" ? undefined : align }),
              onToggleBold: () =>
                updateSelectedTextNodes({
                  fontWeight: primaryTextData?.fontWeight === "bold" ? undefined : "bold",
                }),
              onSetTextColor: (color) => updateSelectedTextNodes({ textColor: color }),
              onSetColor: (color) => {
                if (selectedNodes.length > 0) {
                  for (const n of selectedNodes) doc.setNodeColor(n.id, color)
                } else if (selectedEdges.length > 0) {
                  for (const e of selectedEdges) doc.setEdgeColor(e.id, color)
                }
              },
              onGroupSelection: doc.groupSelection,
              onAlign: doc.alignSelection,
              onDistribute: doc.distributeSelection,
              onDuplicate: doc.duplicateSelection,
              onBringToFront: () => {
                if (selectedNodes[0]) doc.bringTo(selectedNodes[0].id, "front")
              },
              onSendToBack: () => {
                if (selectedNodes[0]) doc.bringTo(selectedNodes[0].id, "back")
              },
              onDelete: doc.removeSelected,
              edgeId: selectedEdges[0]?.id,
              edgeLabel: (selectedEdges[0]?.data as CanvasEdgeData | undefined)?.label,
              edgeArrowMode: (() => {
                const ed = selectedEdges[0]?.data as CanvasEdgeData | undefined
                const toEnd = ed?.toEnd ?? "arrow"
                const fromEnd = ed?.fromEnd ?? "none"
                if (toEnd === "arrow" && fromEnd === "arrow") return "both"
                if (toEnd === "none" && fromEnd === "none") return "none"
                return "to"
              })(),
              edgePathStyle:
                (selectedEdges[0]?.data as CanvasEdgeData | undefined)?.pathStyle ?? "bezier",
              edgeLineStyle:
                (selectedEdges[0]?.data as CanvasEdgeData | undefined)?.lineStyle ?? "solid",
              edgeArrowStyle:
                (selectedEdges[0]?.data as CanvasEdgeData | undefined)?.arrowStyle ?? "triangle",
              onSetEdgePathStyle: (pathStyle) => {
                for (const e of selectedEdges) {
                  doc.updateEdgeData(e.id, {
                    pathStyle: pathStyle === "bezier" ? undefined : pathStyle,
                  })
                }
              },
              onSetEdgeLineStyle: (lineStyle) => {
                for (const e of selectedEdges) {
                  doc.updateEdgeData(e.id, {
                    lineStyle: lineStyle === "solid" ? undefined : lineStyle,
                  })
                }
              },
              onSetEdgeArrowStyle: (arrowStyle) => {
                for (const e of selectedEdges) {
                  doc.updateEdgeData(e.id, {
                    arrowStyle: arrowStyle === "triangle" ? undefined : arrowStyle,
                  })
                }
              },
              onCycleArrows: (cycleMode) => {
                if (selectedEdges[0]) doc.cycleArrows(selectedEdges[0].id, cycleMode)
              },
            }}
          />
        ) : null}

        {/* Context Menu */}
        <CanvasContextMenu
          menu={menu}
          onClose={closeMenu}
          onAddNode={(type, flowPos) => doc.addNode(type, flowPos)}
          hasClipboard={doc.hasClipboard}
          onPasteClipboard={doc.pasteClipboard}
          onDuplicateNode={doc.duplicateNode}
          onBringToFront={(id) => doc.bringTo(id, "front")}
          onSendToBack={(id) => doc.bringTo(id, "back")}
          onSetNodeColor={doc.setNodeColor}
          onRemoveNode={doc.removeNode}
          targetEdgeData={
            menu?.kind === "edge" && menu.targetId
              ? (doc.edges.find((e) => e.id === menu.targetId)?.data as CanvasEdgeData | undefined)
              : undefined
          }
          onCycleArrows={doc.cycleArrows}
          onSetEdgeLineStyle={(id, lineStyle) =>
            doc.updateEdgeData(id, { lineStyle: lineStyle === "solid" ? undefined : lineStyle })
          }
          onSetEdgePathStyle={(id, pathStyle) =>
            doc.updateEdgeData(id, { pathStyle: pathStyle === "bezier" ? undefined : pathStyle })
          }
          onSetEdgeArrowStyle={(id, arrowStyle) =>
            doc.updateEdgeData(id, {
              arrowStyle: arrowStyle === "triangle" ? undefined : arrowStyle,
            })
          }
          onSetEdgeColor={doc.setEdgeColor}
          onRemoveEdge={doc.removeEdge}
          onAutoLayout={() => doc.autoLayout()}
        />

        {/* Mermaid Import Dialog */}
        <CanvasMermaidDialog
          open={mermaidOpen}
          onOpenChange={setMermaidOpen}
          onInsert={(nodes, edges) => doc.addNodesAndEdges(nodes, edges)}
          flowCenter={rf.screenToFlowPosition({
            x: window.innerWidth / 2,
            y: window.innerHeight / 2,
          })}
        />

        {/* Arrow-drop quick create menu (Obsidian-style) */}
        {connectDropMenu ? (
          <>
            <div className="fixed inset-0 z-20" onClick={() => setConnectDropMenu(null)} />
            <div
              className="fixed z-30 min-w-[200px] overflow-hidden rounded-xl border border-line/80 bg-surface-overlay/95 p-1.5 shadow-4 backdrop-blur-md"
              style={{ left: connectDropMenu.x, top: connectDropMenu.y }}
            >
              <MenuItem
                onClick={() => {
                  const pos = { x: connectDropMenu.flow.x, y: connectDropMenu.flow.y - 60 }
                  const newId = doc.addNode("text", pos)
                  if (newId) {
                    doc.onConnect({
                      source: connectDropMenu.fromNodeId,
                      target: newId,
                      sourceHandle: connectDropMenu.fromHandleId,
                      targetHandle: oppositeTargetHandle(connectDropMenu.fromHandleId),
                    })
                  }
                  setConnectDropMenu(null)
                }}
              >
                {t("canvas.textCard")}
              </MenuItem>
              <MenuItem
                onClick={() => {
                  pendingConnectNoteRef.current = {
                    flow: connectDropMenu.flow,
                    fromNodeId: connectDropMenu.fromNodeId,
                    fromHandleId: connectDropMenu.fromHandleId,
                  }
                  setConnectDropMenu(null)
                  setNotePickerOpen(true)
                }}
              >
                {t("canvas.noteCard")}
              </MenuItem>
            </div>
          </>
        ) : null}

        {/* Vault Note Picker Modal */}
        <CanvasNotePickerModal
          open={notePickerOpen}
          onOpenChange={(open) => {
            setNotePickerOpen(open)
            if (!open) pendingConnectNoteRef.current = null
          }}
          treeItems={treeItems ?? []}
          vault={vault}
          onSelectNote={handleSelectNote}
        />

        {/* Hidden Image File Input */}
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={handleFileInputChange}
        />
      </CanvasCtx.Provider>
    </div>
  )
}

export function CanvasEditor(props: CanvasEditorProps) {
  return (
    <ReactFlowProvider>
      <CanvasEditorInner {...props} />
    </ReactFlowProvider>
  )
}
