import type { Edge, EdgeMarker, Node } from "@xyflow/react"
import { OBSIDIAN_CANVAS_PRESET_COLORS } from "@/lib/themes"

// ── Obsidian Canvas JSON schema (subset) ─────────────────────────────────────
// https://jsoncanvas.org/spec/1.0/

type CanvasNodeType = "text" | "file" | "link" | "group"
type CanvasSide = "top" | "right" | "bottom" | "left"
export type CanvasEdgeEnd = "none" | "arrow"

interface CanvasNodeBase {
  id: string
  type: CanvasNodeType
  x: number
  y: number
  width: number
  height: number
  /** Preset "1".."6" or hex like "#rrggbb". */
  color?: string
}

export type CanvasTextAlign = "left" | "center" | "right"
export type CanvasVerticalAlign = "top" | "middle" | "bottom"
export type CanvasFontWeight = "normal" | "bold"
export type CanvasNodeShape =
  | "rectangle"
  | "pill"
  | "diamond"
  | "parallelogram"
  | "circle"
  | "predefined-process"
  | "document"
  | "database"

interface CanvasTextNode extends CanvasNodeBase {
  type: "text"
  text: string
  textAlign?: CanvasTextAlign
  verticalAlign?: CanvasVerticalAlign
  fontWeight?: CanvasFontWeight
  textColor?: string
  shape?: CanvasNodeShape
}

interface CanvasFileNode extends CanvasNodeBase {
  type: "file"
  file: string
  subpath?: string
}

interface CanvasLinkNode extends CanvasNodeBase {
  type: "link"
  url: string
}

interface CanvasGroupNode extends CanvasNodeBase {
  type: "group"
  label?: string
  background?: string
  backgroundStyle?: "cover" | "ratio" | "repeat"
}

type CanvasNode = CanvasTextNode | CanvasFileNode | CanvasLinkNode | CanvasGroupNode

export type CanvasEdgePathStyle = "bezier" | "straight" | "step" | "smoothstep"
export type CanvasEdgeLineStyle = "solid" | "dotted" | "dashed" | "long-dashed"
export type CanvasEdgeArrowStyle =
  | "triangle"
  | "triangle-outline"
  | "chevron"
  | "diamond"
  | "diamond-outline"
  | "circle"
  | "circle-outline"
  | "bar"

interface CanvasEdge {
  id: string
  fromNode: string
  fromSide?: CanvasSide
  fromEnd?: CanvasEdgeEnd
  toNode: string
  toSide?: CanvasSide
  toEnd?: CanvasEdgeEnd
  color?: string
  label?: string
  pathStyle?: CanvasEdgePathStyle
  lineStyle?: CanvasEdgeLineStyle
  arrowStyle?: CanvasEdgeArrowStyle
}

export interface CanvasFile {
  nodes: CanvasNode[]
  edges: CanvasEdge[]
  [key: string]: unknown
}

// ── XyFlow node data shapes ──────────────────────────────────────────────────

export interface TextNodeData {
  text: string
  color?: string
  textAlign?: CanvasTextAlign
  verticalAlign?: CanvasVerticalAlign
  fontWeight?: CanvasFontWeight
  textColor?: string
  shape?: CanvasNodeShape
  [key: string]: unknown
}

export interface FileNodeData {
  file: string
  subpath?: string
  color?: string
  [key: string]: unknown
}

export interface GroupNodeData {
  label?: string
  color?: string
  [key: string]: unknown
}

interface CanvasGeometry {
  x: number
  y: number
  width: number
  height: number
}

interface CanvasInternalData {
  __canvasNodeType?: CanvasNodeType
  __canvasExtras?: Record<string, unknown>
  /** Geometry as read from the file: an untouched node is written back with these exact values. */
  __canvasGeom?: CanvasGeometry
  /** The whole node object of a type this app does not know; written back as it was read (CRE-02). */
  __canvasRaw?: Record<string, unknown>
}

/** Node data of the read-only placeholder shown for node types this app does not know. */
export interface UnknownNodeData {
  /** The `type` string of the original node. */
  originalType: string
  [key: string]: unknown
}

export type CanvasFlowNode = Node<TextNodeData | FileNodeData | GroupNodeData | UnknownNodeData>

const KNOWN_NODE_TYPES = new Set(["text", "file", "link", "group"])

// ── Parse / serialize ─────────────────────────────────────────────────────────

export function parseCanvas(json: string | null | undefined): CanvasFile {
  if (!json) return { nodes: [], edges: [] }
  try {
    const data = JSON.parse(json) as Partial<CanvasFile>
    return {
      ...data,
      nodes: Array.isArray(data.nodes) ? data.nodes : [],
      edges: Array.isArray(data.edges) ? data.edges : [],
    } as CanvasFile
  } catch {
    return { nodes: [], edges: [] }
  }
}

export function serializeCanvas(file: CanvasFile): string {
  return JSON.stringify(file, null, 2) + "\n"
}

export const CANONICAL_EMPTY_CANVAS = '{\n  "nodes": [],\n  "edges": []\n}\n'

/**
 * Accept only the part of the JSON Canvas format we can persist losslessly and
 * return its canonical serialized form. Unlike parseCanvas this is deliberately
 * strict: invalid editor output must never replace the on-disk canvas.
 */
export function validateAndSerializeCanvas(json: string): string {
  let data: unknown
  try {
    // A byte order mark is not JSON. The file write puts the BOM back from the file on disk.
    data = JSON.parse(json.replace(/^\uFEFF/u, ""))
  } catch {
    throw new Error("Canvas content must be valid JSON")
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("Canvas content must be a JSON object")
  }
  const file = data as Partial<CanvasFile> & Record<string, unknown>
  if (Object.keys(file).length === 0) {
    return serializeCanvas({ nodes: [], edges: [] })
  }
  // JSON Canvas 1.0 makes both arrays optional: a missing one is empty (SAVE-01).
  const nodes = file.nodes ?? []
  const edges = file.edges ?? []
  if (!Array.isArray(nodes) || !Array.isArray(edges)) {
    throw new Error("Canvas content must contain nodes and edges arrays")
  }
  // Keep future/third-party top-level fields intact; nodes and edges themselves
  // are likewise carried through untouched.
  const { nodes: _nodes, edges: _edges, ...unknownFields } = file
  return JSON.stringify({ nodes, edges, ...unknownFields }, null, 2) + "\n"
}

// ── ID generation ──────────────────────────────────────────────────────────────

let counter = 0
export function newCanvasId(): string {
  counter = (counter + 1) & 0xffff
  const rand = Math.random().toString(16).slice(2, 6)
  return `${Date.now().toString(16)}${counter.toString(16).padStart(4, "0")}${rand}`
}

// ── Obsidian Advanced Canvas styleAttributes mappers ─────────────────────────

function parseObsidianTextAlign(raw: unknown): CanvasTextAlign | undefined {
  if (raw === "left" || raw === "center" || raw === "right") return raw
  return undefined
}

function parseObsidianPathStyle(raw: unknown): CanvasEdgePathStyle | undefined {
  if (raw === "direct" || raw === "straight") return "straight"
  if (raw === "square" || raw === "a-star" || raw === "smoothstep") return "smoothstep"
  if (raw === "step") return "step"
  if (raw === "bezier") return "bezier"
  return undefined
}

function toObsidianPathfinding(
  style: CanvasEdgePathStyle | undefined,
  prev: unknown,
): string | undefined {
  if (style === "straight") return "direct"
  if (style === "smoothstep") return prev === "a-star" ? "a-star" : "square"
  if (style === "step") return "square"
  return undefined
}

function parseObsidianLineStyle(raw: unknown): CanvasEdgeLineStyle | undefined {
  if (raw === "dotted") return "dotted"
  if (raw === "short-dashed" || raw === "dashed") return "dashed"
  if (raw === "long-dashed") return "long-dashed"
  if (raw === "solid") return "solid"
  return undefined
}

function toObsidianLinePath(style: CanvasEdgeLineStyle | undefined): string | undefined {
  if (style === "dotted") return "dotted"
  if (style === "dashed") return "short-dashed"
  if (style === "long-dashed") return "long-dashed"
  return undefined
}

function parseObsidianArrowStyle(raw: unknown): CanvasEdgeArrowStyle | undefined {
  if (raw === "triangle") return "triangle"
  if (raw === "triangle-outline" || raw === "outlined-triangle") return "triangle-outline"
  if (raw === "thin-triangle" || raw === "halved-triangle" || raw === "chevron") return "chevron"
  if (raw === "diamond") return "diamond"
  if (raw === "diamond-outline" || raw === "outlined-diamond") return "diamond-outline"
  if (raw === "circle") return "circle"
  if (raw === "circle-outline" || raw === "outlined-circle") return "circle-outline"
  if (raw === "blunt" || raw === "bar") return "bar"
  return undefined
}

function toObsidianArrow(style: CanvasEdgeArrowStyle | undefined): string | undefined {
  if (!style || style === "triangle") return undefined
  if (style === "triangle-outline") return "outlined-triangle"
  if (style === "chevron") return "thin-triangle"
  if (style === "diamond-outline") return "outlined-diamond"
  if (style === "circle-outline") return "outlined-circle"
  if (style === "bar") return "blunt"
  return style
}

// ── Obsidian → XyFlow ─────────────────────────────────────────────────────────

export function toReactFlow(file: CanvasFile): {
  nodes: CanvasFlowNode[]
  edges: Edge[]
} {
  const nodes: CanvasFlowNode[] = file.nodes.map((n) => {
    const { id, type, x, y, width, height, color, ...extras } = n
    const geom: CanvasGeometry = { x, y, width, height }
    if (!KNOWN_NODE_TYPES.has(type)) {
      // Unknown type (spec extension, another app): keep the whole object and show a placeholder.
      return {
        id,
        position: { x, y },
        style: { width, height },
        width,
        height,
        type: "unknown",
        data: {
          originalType: String(type),
          __canvasRaw: n as unknown as Record<string, unknown>,
          __canvasGeom: geom,
        } as UnknownNodeData & CanvasInternalData,
        zIndex: 2,
      }
    }
    const base = {
      id,
      position: { x, y },
      style: { width, height },
      width,
      height,
    }
    if (n.type === "group") {
      return {
        ...base,
        type: "group",
        data: {
          label: n.label,
          color,
          __canvasNodeType: type,
          __canvasExtras: extras,
          __canvasGeom: geom,
        } as GroupNodeData & CanvasInternalData,
        // Groups render behind other nodes and never grab pointer events on body.
        zIndex: 0,
        selectable: true,
        draggable: true,
      }
    }
    if (n.type === "file") {
      return {
        ...base,
        type: "file",
        data: {
          file: n.file,
          subpath: n.subpath,
          color,
          __canvasNodeType: type,
          __canvasExtras: extras,
          __canvasGeom: geom,
        } as FileNodeData & CanvasInternalData,
        zIndex: 2,
      }
    }
    if (n.type === "link") {
      // Render link as a file-ish card (url in `file` slot is fine for v1 display).
      return {
        ...base,
        type: "file",
        data: {
          file: (n as CanvasLinkNode).url,
          color,
          __canvasNodeType: type,
          __canvasExtras: extras,
          __canvasGeom: geom,
        } as FileNodeData & CanvasInternalData,
        zIndex: 2,
      }
    }
    // text (default)
    const textNode = n as CanvasTextNode
    const {
      text: _t,
      textAlign,
      verticalAlign,
      fontWeight,
      textColor,
      shape: rawShape,
      ...textExtras
    } = extras as Record<string, unknown> & Partial<CanvasTextNode>
    const styleAttrs = textExtras.styleAttributes as Record<string, unknown> | undefined
    const resolvedTextAlign = textAlign ?? parseObsidianTextAlign(styleAttrs?.textAlign)
    const resolvedShape = (rawShape ??
      (typeof styleAttrs?.shape === "string" ? styleAttrs.shape : undefined)) as
      CanvasNodeShape | undefined
    return {
      ...base,
      type: "text",
      data: {
        text: textNode.text ?? "",
        color,
        ...(resolvedTextAlign ? { textAlign: resolvedTextAlign } : {}),
        ...(verticalAlign ? { verticalAlign } : {}),
        ...(fontWeight ? { fontWeight } : {}),
        ...(textColor ? { textColor } : {}),
        ...(resolvedShape && resolvedShape !== "rectangle" ? { shape: resolvedShape } : {}),
        __canvasNodeType: type,
        __canvasExtras: textExtras,
        __canvasGeom: geom,
      } as TextNodeData & CanvasInternalData,
      zIndex: 2,
    }
  })

  const edges: Edge[] = file.edges.map((e) => {
    const {
      id,
      fromNode,
      fromSide,
      fromEnd,
      toNode,
      toSide,
      toEnd,
      color,
      label,
      pathStyle,
      lineStyle,
      arrowStyle,
      ...extras
    } = e
    const edgeStyleAttrs = (extras as Record<string, unknown>).styleAttributes as
      Record<string, unknown> | undefined
    const resolvedPathStyle = pathStyle ?? parseObsidianPathStyle(edgeStyleAttrs?.pathfindingMethod)
    const resolvedLineStyle = lineStyle ?? parseObsidianLineStyle(edgeStyleAttrs?.path)
    const resolvedArrowStyle = arrowStyle ?? parseObsidianArrowStyle(edgeStyleAttrs?.arrow)
    const resolvedToEnd = toEnd ?? "arrow"
    const resolvedFromEnd = fromEnd ?? "none"
    const css = colorToCss(color)
    return {
      id,
      type: "canvasEdge",
      source: fromNode,
      target: toNode,
      sourceHandle: fromSide ? `s-${fromSide}` : undefined,
      targetHandle: toSide ? `t-${toSide}` : undefined,
      markerEnd: arrowMarker(resolvedToEnd, css),
      markerStart: arrowMarker(resolvedFromEnd, css),
      style: css ? { stroke: css } : undefined,
      data: {
        color,
        label,
        toEnd: resolvedToEnd,
        fromEnd: resolvedFromEnd,
        ...(resolvedPathStyle ? { pathStyle: resolvedPathStyle } : {}),
        ...(resolvedLineStyle ? { lineStyle: resolvedLineStyle } : {}),
        ...(resolvedArrowStyle ? { arrowStyle: resolvedArrowStyle } : {}),
        __canvasEdgeExtras: extras,
      },
    }
  })

  return { nodes, edges }
}

const ARROW_CLOSED_MARKER: EdgeMarker["type"] = "arrowclosed"

export function arrowMarker(end: CanvasEdgeEnd, css?: string): EdgeMarker | undefined {
  return end === "arrow"
    ? { type: ARROW_CLOSED_MARKER, color: css, width: 18, height: 18 }
    : undefined
}

export interface CanvasEdgeData {
  color?: string
  label?: string
  toEnd?: CanvasEdgeEnd
  fromEnd?: CanvasEdgeEnd
  pathStyle?: CanvasEdgePathStyle
  lineStyle?: CanvasEdgeLineStyle
  arrowStyle?: CanvasEdgeArrowStyle
  __canvasEdgeExtras?: Record<string, unknown>
  [key: string]: unknown
}

// ── XyFlow → Obsidian ─────────────────────────────────────────────────────────

function sizeOf(node: CanvasFlowNode): { width: number; height: number } {
  const w =
    (node.width as number | undefined) ??
    (node.style?.width as number | undefined) ??
    (node.measured?.width as number | undefined) ??
    250
  const h =
    (node.height as number | undefined) ??
    (node.style?.height as number | undefined) ??
    (node.measured?.height as number | undefined) ??
    120
  return { width: Number(w), height: Number(h) }
}

/** Round a coordinate the user changed; keep the file's exact value when it is untouched. */
function keepOrRound(current: number, original: number | undefined): number {
  return original !== undefined && current === original ? original : Math.round(current)
}

function geometryOf(node: CanvasFlowNode, orig: CanvasGeometry | undefined): CanvasGeometry {
  const { width, height } = sizeOf(node)
  return {
    x: keepOrRound(node.position.x, orig?.x),
    y: keepOrRound(node.position.y, orig?.y),
    width: keepOrRound(width, orig?.width),
    height: keepOrRound(height, orig?.height),
  }
}

export function fromReactFlow(nodes: CanvasFlowNode[], edges: Edge[]): CanvasFile {
  const outNodes: CanvasNode[] = nodes.map((node) => {
    const data = node.data as Partial<TextNodeData & FileNodeData & GroupNodeData> &
      CanvasInternalData & { __expandedSize?: { width: number; height: number } }
    const geom = geometryOf(
      data.__expandedSize
        ? { ...node, width: data.__expandedSize.width, height: data.__expandedSize.height }
        : node,
      data.__canvasGeom,
    )
    const common = { id: node.id, ...geom }
    if (node.type === "unknown" && data.__canvasRaw) {
      // Only the geometry may differ from what was read; everything else is the original.
      return { ...data.__canvasRaw, ...common } as unknown as CanvasNode
    }
    const extras = data.__canvasExtras ?? {}
    const originalType = data.__canvasNodeType
    if (node.type === "group") {
      return { ...extras, ...common, type: "group", label: data.label, color: data.color }
    }
    if (node.type === "file") {
      if (originalType === "link") {
        return { ...extras, ...common, type: "link", url: data.file ?? "", color: data.color }
      }
      return {
        ...extras,
        ...common,
        type: "file",
        file: data.file ?? "",
        subpath: data.subpath,
        color: data.color,
      }
    }
    const existingStyleAttrs =
      extras.styleAttributes && typeof extras.styleAttributes === "object"
        ? { ...(extras.styleAttributes as Record<string, unknown>) }
        : undefined
    if (existingStyleAttrs) {
      if (data.textAlign) {
        existingStyleAttrs.textAlign = data.textAlign
      } else {
        delete existingStyleAttrs.textAlign
      }
      if (data.shape && data.shape !== "rectangle") {
        existingStyleAttrs.shape = data.shape
      } else {
        delete existingStyleAttrs.shape
      }
    }
    const nextExtras = existingStyleAttrs
      ? {
          ...extras,
          ...(Object.keys(existingStyleAttrs).length > 0
            ? { styleAttributes: existingStyleAttrs }
            : {}),
        }
      : extras
    if (existingStyleAttrs && Object.keys(existingStyleAttrs).length === 0) {
      delete (nextExtras as Record<string, unknown>).styleAttributes
    }
    return {
      ...nextExtras,
      ...common,
      type: "text",
      text: data.text ?? "",
      color: data.color,
      ...(data.textAlign ? { textAlign: data.textAlign } : {}),
      ...(data.verticalAlign ? { verticalAlign: data.verticalAlign } : {}),
      ...(data.fontWeight ? { fontWeight: data.fontWeight } : {}),
      ...(data.textColor ? { textColor: data.textColor } : {}),
      ...(data.shape && data.shape !== "rectangle" ? { shape: data.shape } : {}),
    }
  })

  const outEdges: CanvasEdge[] = edges.map((e) => {
    const d = (e.data ?? {}) as CanvasEdgeData
    const toEnd = d.toEnd ?? (e.markerEnd ? "arrow" : "none")
    const fromEnd = d.fromEnd ?? (e.markerStart ? "arrow" : "none")
    const label = d.label ?? (typeof e.label === "string" ? e.label : undefined)
    const edgeExtras = { ...(d.__canvasEdgeExtras ?? {}) }
    const existingEdgeStyleAttrs =
      edgeExtras.styleAttributes && typeof edgeExtras.styleAttributes === "object"
        ? { ...(edgeExtras.styleAttributes as Record<string, unknown>) }
        : undefined
    if (existingEdgeStyleAttrs) {
      const nextPathfinding = toObsidianPathfinding(
        d.pathStyle,
        existingEdgeStyleAttrs.pathfindingMethod,
      )
      if (nextPathfinding) {
        existingEdgeStyleAttrs.pathfindingMethod = nextPathfinding
      } else {
        delete existingEdgeStyleAttrs.pathfindingMethod
      }
      const nextLinePath = toObsidianLinePath(d.lineStyle)
      if (nextLinePath) {
        existingEdgeStyleAttrs.path = nextLinePath
      } else {
        delete existingEdgeStyleAttrs.path
      }
      const nextArrow = toObsidianArrow(d.arrowStyle)
      if (nextArrow) {
        existingEdgeStyleAttrs.arrow = nextArrow
      } else {
        delete existingEdgeStyleAttrs.arrow
      }
      if (Object.keys(existingEdgeStyleAttrs).length > 0) {
        edgeExtras.styleAttributes = existingEdgeStyleAttrs
      } else {
        delete edgeExtras.styleAttributes
      }
    }
    return {
      ...edgeExtras,
      id: e.id,
      fromNode: e.source,
      fromSide: handleToSide(e.sourceHandle, "s"),
      toNode: e.target,
      toSide: handleToSide(e.targetHandle, "t"),
      toEnd,
      fromEnd,
      color: d.color,
      label: label && label.length > 0 ? label : undefined,
      ...(d.pathStyle ? { pathStyle: d.pathStyle } : {}),
      ...(d.lineStyle ? { lineStyle: d.lineStyle } : {}),
      ...(d.arrowStyle ? { arrowStyle: d.arrowStyle } : {}),
    }
  })

  return { nodes: outNodes, edges: outEdges }
}

function handleToSide(
  handle: string | null | undefined,
  prefix: "s" | "t",
): CanvasSide | undefined {
  if (!handle) return undefined
  const side = handle.replace(`${prefix}-`, "")
  if (side === "top" || side === "right" || side === "bottom" || side === "left") {
    return side
  }
  return undefined
}

// ── Color mapping (Obsidian presets → CSS) ────────────────────────────────────

export function colorToCss(color: string | undefined): string | undefined {
  if (!color) return undefined
  if (color.startsWith("#")) return color
  return OBSIDIAN_CANVAS_PRESET_COLORS[color] ?? undefined
}

export const PRESET_COLOR_KEYS = ["1", "2", "3", "4", "5", "6"] as const

// ── Geometry ──────────────────────────────────────────────────────────────────

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

export function nodeRect(node: CanvasFlowNode): Rect {
  const width =
    (node.width as number | undefined) ??
    (node.style?.width as number | undefined) ??
    (node.measured?.width as number | undefined) ??
    250
  const height =
    (node.height as number | undefined) ??
    (node.style?.height as number | undefined) ??
    (node.measured?.height as number | undefined) ??
    120
  return { x: node.position.x, y: node.position.y, width: Number(width), height: Number(height) }
}

/** True when `inner`'s center lies within `outer` (Obsidian-style loose containment). */
export function rectContains(outer: Rect, inner: Rect): boolean {
  const cx = inner.x + inner.width / 2
  const cy = inner.y + inner.height / 2
  return (
    cx >= outer.x && cx <= outer.x + outer.width && cy >= outer.y && cy <= outer.y + outer.height
  )
}

// ── Duplication (remap ids, offset) ──────────────────────────────────────────

export function duplicateGraph(
  nodes: CanvasFlowNode[],
  edges: Edge[],
  offset = 32,
): { nodes: CanvasFlowNode[]; edges: Edge[] } {
  const idMap = new Map<string, string>()
  const newNodes = nodes.map((n) => {
    const id = newCanvasId()
    idMap.set(n.id, id)
    return {
      ...n,
      id,
      position: { x: n.position.x + offset, y: n.position.y + offset },
      selected: true,
    }
  })
  // Only keep edges whose both ends are inside the duplicated set.
  const newEdges = edges
    .filter((e) => idMap.has(e.source) && idMap.has(e.target))
    .map((e) => ({
      ...e,
      id: newCanvasId(),
      source: idMap.get(e.source)!,
      target: idMap.get(e.target)!,
      selected: true,
    }))
  return { nodes: newNodes, edges: newEdges }
}
