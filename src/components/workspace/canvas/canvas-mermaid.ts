import type { Edge } from "@xyflow/react"
import { newCanvasId, arrowMarker, type CanvasFlowNode } from "@/lib/canvas-format"
import { getNodeRect } from "./canvas-alignment"
import { computeAutoLayout } from "./canvas-layout"

/** What is wrong with a line; the dialog turns it into text. */
type MermaidDiagnostic =
  | { kind: "notFlowchart"; line: number; severity: "error" }
  | { kind: "badLine"; line: number; severity: "error" }
  | { kind: "skipped"; line: number; construct: string; severity: "warning" }

// The arrow kinds, each with an optional label: `-->|yes|`, `-- yes -->`, `---`, `-.->`, `==>`.
const EDGE_RE =
  /^(.*?)\s*((?:-->|-\.->|==>|---)\|(.*?)\|(?:-->)?|--(?![->])\s*(.*?)\s*-->|-->|---|-\.->|==>|--)\s*(.*)$/

const unquote = (label: string) =>
  label.trim().replace(/^["\u201c\u201d](.*)["\u201c\u201d]$/, "$1")

// The labels of nodes and arrows. What is outside them is syntax.
const LABEL_RE = /(\[[^\]]*\]|\([^)]*\)|\|[^|]*\||\w>[^[\]]*\])/

/** macOS turns `--` into a dash while the text is typed; in an arrow it can only be `--`. */
const restoreArrows = (line: string) =>
  line
    .split(LABEL_RE)
    .map((part, index) => (index % 2 ? part : part.replace(/[\u2013\u2014]/g, "--")))
    .join("")

/** `A[One] ~> C[Done]`: two nodes and an arrow nobody knows, not one node with a long label. */
function spansNodes(token: string): boolean {
  const bare = token.replace(/["\u201c\u201d][^"\u201c\u201d]*["\u201c\u201d]/g, "")
  return /^[^[(]*\(/.test(bare) ? /\).*\(/.test(bare) : /\].*\[/.test(bare)
}

/** The statements of a line: `;` divides them, except in quotes, in labels and in a comment. */
const splitStatements = (line: string): string[] =>
  line.trim().startsWith("%%")
    ? []
    : (line.match(/(?:"[^"]*"|\[[^\]]*\]|\([^)]*\)|\|[^|]*\||[^;])+/g) ?? [])

interface ParsedMermaidNode {
  id: string
  label: string
  shape: "rect" | "rounded" | "stadium" | "subroutine" | "cylinder" | "circle" | "asymmetric"
}

interface ParsedMermaidEdge {
  source: string
  target: string
  label?: string
  arrow: "none" | "arrow" | "both"
}

export interface MermaidParseResult {
  direction: "TD" | "TB" | "LR" | "RL" | "BT"
  nodes: Map<string, ParsedMermaidNode>
  edges: ParsedMermaidEdge[]
  diagnostics: MermaidDiagnostic[]
  isValid: boolean
}

export function parseMermaidFlowchart(code: string): MermaidParseResult {
  const statements = code
    .split("\n")
    .flatMap((line, index) => splitStatements(line).map((text) => ({ text, lineNum: index + 1 })))
  const nodes = new Map<string, ParsedMermaidNode>()
  const edges: ParsedMermaidEdge[] = []
  const diagnostics: MermaidDiagnostic[] = []

  let direction: MermaidParseResult["direction"] = "TD"
  let headerFound = false

  function ensureNode(rawId: string, label?: string, shape: ParsedMermaidNode["shape"] = "rect") {
    const id = rawId.trim()
    if (!id) return
    const existing = nodes.get(id)
    if (!existing) {
      nodes.set(id, {
        id,
        label: label !== undefined ? label : id,
        shape,
      })
    } else if (label !== undefined && existing.label === existing.id) {
      existing.label = label
      existing.shape = shape
    }
  }

  function parseNodeToken(
    token: string,
  ): { id: string; label: string; shape: ParsedMermaidNode["shape"] } | null {
    const trimmed = token.trim()
    if (!trimmed) return null

    // 1. Stadium: id([label])
    const stadium = /^([a-zA-Z0-9_-]+)\(\[(.*?)\]\)$/.exec(trimmed)
    if (stadium) return { id: stadium[1], label: unquote(stadium[2]), shape: "stadium" }

    // 2. Subroutine: id[[label]]
    const subr = /^([a-zA-Z0-9_-]+)\[\[(.*?)\]\]$/.exec(trimmed)
    if (subr) return { id: subr[1], label: unquote(subr[2]), shape: "subroutine" }

    // 3. Cylinder: id[(label)]
    const cyl = /^([a-zA-Z0-9_-]+)\[\((.*?)\)\]$/.exec(trimmed)
    if (cyl) return { id: cyl[1], label: unquote(cyl[2]), shape: "cylinder" }

    // 4. Circle: id((label))
    const circle = /^([a-zA-Z0-9_-]+)\(\((.*?)\)\)$/.exec(trimmed)
    if (circle) return { id: circle[1], label: unquote(circle[2]), shape: "circle" }

    // 5. Rounded: id(label)
    const rounded = /^([a-zA-Z0-9_-]+)\((.*?)\)$/.exec(trimmed)
    if (rounded) return { id: rounded[1], label: unquote(rounded[2]), shape: "rounded" }

    // 6. Asymmetric: id>label]
    const asym = /^([a-zA-Z0-9_-]+)>(.*?)\]$/.exec(trimmed)
    if (asym) return { id: asym[1], label: unquote(asym[2]), shape: "asymmetric" }

    // 7. Rect: id[label]
    const rect = /^([a-zA-Z0-9_-]+)\[(.*?)\]$/.exec(trimmed)
    if (rect) return { id: rect[1], label: unquote(rect[2]), shape: "rect" }

    // 8. Plain ID
    const plain = /^[a-zA-Z0-9_-]+$/.exec(trimmed)
    if (plain) return { id: plain[0], label: plain[0], shape: "rect" }

    return null
  }

  for (const { text, lineNum } of statements) {
    const trimmed = restoreArrows(text.trim())
    if (!trimmed) continue

    if (!headerFound) {
      const header = /^(?:flowchart|graph)(?:\s+(TD|TB|LR|RL|BT))?$/i.exec(trimmed)
      if (!header) {
        // Another kind of diagram, or plain text: its lines would only add noise.
        diagnostics.push({ kind: "notFlowchart", line: lineNum, severity: "error" })
        break
      }
      if (header[1]) direction = header[1].toUpperCase() as MermaidParseResult["direction"]
      headerFound = true
      continue
    }

    const skipped =
      /^(subgraph|end|click|style|linkStyle|direction|classDef|class)(?=\s+[^-=\s]|$)/i.exec(
        trimmed,
      )
    if (skipped) {
      if (skipped[1].toLowerCase() !== "end") {
        diagnostics.push({
          kind: "skipped",
          line: lineNum,
          construct: skipped[1],
          severity: "warning",
        })
      }
      continue
    }

    // One node, or a chain of nodes joined by arrows: `A --> B --> C`.
    const tokens: string[] = []
    const arrows: Pick<ParsedMermaidEdge, "arrow" | "label">[] = []
    let rest = trimmed
    for (let match = EDGE_RE.exec(rest); match; match = EDGE_RE.exec(rest)) {
      const label = unquote(match[3] ?? match[4] ?? "")
      tokens.push(match[1])
      arrows.push({
        label: label || undefined,
        arrow: match[2].replace(/\|.*?\|/, "").includes(">") ? "arrow" : "none",
      })
      rest = match[5]
    }
    tokens.push(rest)

    const parsed = tokens.map(parseNodeToken)
    if (parsed.some((node) => !node) || tokens.some(spansNodes)) {
      diagnostics.push({ kind: "badLine", line: lineNum, severity: "error" })
      continue
    }
    for (const node of parsed) ensureNode(node!.id, node!.label, node!.shape)
    arrows.forEach((arrow, index) =>
      edges.push({ source: parsed[index]!.id, target: parsed[index + 1]!.id, ...arrow }),
    )
  }

  const hasErrors = diagnostics.some((d) => d.severity === "error")
  return {
    direction,
    nodes,
    edges,
    diagnostics,
    isValid: !hasErrors && nodes.size > 0,
  }
}

export function convertMermaidToCanvas(
  result: MermaidParseResult,
  center: { x: number; y: number },
): { nodes: CanvasFlowNode[]; edges: Edge[] } {
  if (!result.isValid || result.nodes.size === 0) {
    return { nodes: [], edges: [] }
  }

  const idMap = new Map<string, string>()
  const nodes: CanvasFlowNode[] = []
  const edges: Edge[] = []

  const isHorizontal = result.direction === "LR" || result.direction === "RL"

  // Create canvas flow nodes
  for (const [mId, mNode] of result.nodes) {
    const flowId = newCanvasId()
    idMap.set(mId, flowId)

    // Calculate initial dimensions based on label length
    const lines = mNode.label.split("\n")
    const maxLineLen = Math.max(...lines.map((l) => l.length), 4)
    const width = Math.max(160, Math.min(320, maxLineLen * 11 + 40))
    const height = Math.max(80, Math.min(240, lines.length * 24 + 48))

    nodes.push({
      id: flowId,
      type: "text",
      position: { x: center.x, y: center.y },
      width,
      height,
      style: { width, height },
      selected: true,
      data: {
        text: mNode.label,
        __canvasNodeType: "text",
      },
      zIndex: 1,
    })
  }

  // Create canvas edges
  for (const mEdge of result.edges) {
    const sId = idMap.get(mEdge.source)
    const tId = idMap.get(mEdge.target)
    if (!sId || !tId) continue

    edges.push({
      id: newCanvasId(),
      type: "canvasEdge",
      source: sId,
      target: tId,
      sourceHandle: isHorizontal ? "s-right" : "s-bottom",
      targetHandle: isHorizontal ? "t-left" : "t-top",
      markerEnd: arrowMarker(mEdge.arrow === "arrow" ? "arrow" : "none"),
      selected: true,
      data: {
        toEnd: mEdge.arrow === "arrow" ? "arrow" : "none",
        fromEnd: "none",
        label: mEdge.label,
      },
    })
  }

  // Compute auto-layout
  const layoutedNodes = computeAutoLayout(nodes, edges, {
    direction: isHorizontal ? "LR" : "TB",
    gapX: 48,
    gapY: 56,
  })

  // The layout grows from its first row; put the whole diagram around the centre.
  const rects = layoutedNodes.map(getNodeRect)
  const left = Math.min(...rects.map((r) => r.x))
  const right = Math.max(...rects.map((r) => r.x + r.width))
  const top = Math.min(...rects.map((r) => r.y))
  const bottom = Math.max(...rects.map((r) => r.y + r.height))
  const dx = Math.round(center.x - (left + right) / 2)
  const dy = Math.round(center.y - (top + bottom) / 2)

  return {
    nodes: layoutedNodes.map((n) => ({
      ...n,
      position: { x: n.position.x + dx, y: n.position.y + dy },
    })),
    edges,
  }
}
