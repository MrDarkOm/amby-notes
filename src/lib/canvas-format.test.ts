import { MarkerType, NodeChangeset } from "@xyflow/react"
import { describe, expect, it } from "vitest"
import {
  arrowMarker,
  fromReactFlow,
  nodeRect,
  parseCanvas,
  toReactFlow,
  validateAndSerializeCanvas,
} from "./canvas-format"

describe("validateAndSerializeCanvas", () => {
  it("normalizes a valid Canvas document before persistence", () => {
    expect(validateAndSerializeCanvas('{"edges":[],"nodes":[],"pluginData":{"x":1}}')).toBe(
      '{\n  "nodes": [],\n  "edges": [],\n  "pluginData": {\n    "x": 1\n  }\n}\n',
    )
  })

  it("normalizes an empty JSON object into canonical empty canvas", () => {
    expect(validateAndSerializeCanvas("{}")).toBe('{\n  "nodes": [],\n  "edges": []\n}\n')
  })

  // SAVE-01: these real files used to fail the strict check and open as an empty canvas.
  it("accepts a UTF-8 BOM and a canvas without nodes or edges (both are optional in JSON Canvas)", () => {
    expect(validateAndSerializeCanvas('\uFEFF{"nodes":[],"edges":[]}')).toBe(
      validateAndSerializeCanvas('{"nodes":[],"edges":[]}'),
    )
    const onlyNodes = JSON.parse(
      validateAndSerializeCanvas(
        '{"nodes":[{"id":"a","type":"text","x":0,"y":0,"width":1,"height":1,"text":"t"}],"extra":1}',
      ),
    )
    expect(onlyNodes.nodes).toHaveLength(1)
    expect(onlyNodes.edges).toEqual([])
    expect(onlyNodes.extra).toBe(1)
    expect(JSON.parse(validateAndSerializeCanvas('{"edges":[]}')).nodes).toEqual([])
  })

  it("rejects malformed or incomplete Canvas JSON", () => {
    expect(() => validateAndSerializeCanvas("not json")).toThrow("valid JSON")
    expect(() => validateAndSerializeCanvas('{"nodes":{}}')).toThrow("nodes and edges")
  })

  it("preserves unknown top-level, node, link, group, and edge fields", () => {
    const source = {
      nodes: [
        {
          id: "link",
          type: "link",
          x: 1,
          y: 2,
          width: 100,
          height: 80,
          url: "https://example.com",
          plugin: { keep: true },
        },
        {
          id: "group",
          type: "group",
          x: 0,
          y: 0,
          width: 200,
          height: 100,
          label: "Group",
          background: "#fff",
        },
      ],
      edges: [{ id: "edge", fromNode: "link", toNode: "group", toEnd: "arrow", custom: "keep" }],
      pluginData: { keep: true },
    }
    const flow = toReactFlow(parseCanvas(JSON.stringify(source)))
    const roundTrip = fromReactFlow(flow.nodes, flow.edges)
    expect(roundTrip.nodes[0]).toMatchObject({
      type: "link",
      url: "https://example.com",
      plugin: { keep: true },
    })
    expect(roundTrip.nodes[1]).toMatchObject({ background: "#fff" })
    expect(roundTrip.edges[0]).toMatchObject({ custom: "keep" })
  })
})

// CRE-02: nodes of types this app does not know (spec extensions, other apps) and
// the exact coordinates of untouched nodes must survive a load/edit/save round trip.
describe("canvas round trip keeps what it does not understand (CRE-02)", () => {
  const unknownNode = {
    id: "u1",
    type: "whiteboard",
    x: 10.5,
    y: -20.25,
    width: 300.5,
    height: 200,
    color: "3",
    strokes: [{ p: [1, 2, 3] }],
    pluginMeta: { a: 1 },
  }
  const textNode = { id: "t1", type: "text", x: 0.5, y: 1.5, width: 250.4, height: 120, text: "hi" }
  const source = JSON.stringify({ nodes: [unknownNode, textNode], edges: [] })

  function roundTripWith(edit?: (nodes: ReturnType<typeof toReactFlow>["nodes"]) => void) {
    const { nodes, edges } = toReactFlow(parseCanvas(source))
    edit?.(nodes)
    return fromReactFlow(nodes, edges)
  }

  it("writes an unknown node back unchanged after another node was edited", () => {
    const out = roundTripWith((nodes) => {
      const t = nodes.find((n) => n.id === "t1")!
      t.data = { ...t.data, text: "edited" }
    })
    expect(out.nodes.find((n) => n.id === "u1")).toEqual(unknownNode)
    expect((out.nodes.find((n) => n.id === "t1") as { text: string }).text).toBe("edited")
  })

  it("does not round the coordinates of untouched nodes", () => {
    const out = roundTripWith()
    expect(out.nodes.find((n) => n.id === "t1")).toMatchObject({ x: 0.5, y: 1.5, width: 250.4 })
    expect(out.nodes.find((n) => n.id === "u1")).toMatchObject({ x: 10.5, width: 300.5 })
  })

  it("moves an unknown node by changing only its geometry", () => {
    const out = roundTripWith((nodes) => {
      nodes.find((n) => n.id === "u1")!.position = { x: 40, y: 50 }
    })
    expect(out.nodes.find((n) => n.id === "u1")).toEqual({ ...unknownNode, x: 40, y: 50 })
  })

  it("renders unknown nodes with a read-only placeholder node type", () => {
    const { nodes } = toReactFlow(parseCanvas(source))
    expect(nodes.find((n) => n.id === "u1")!.type).toBe("unknown")
  })

  it("serializes resized node dimensions applied through a v13 NodeChangeset", () => {
    const { nodes, edges } = toReactFlow(parseCanvas(source))
    const changes = new NodeChangeset([
      {
        id: "t1",
        type: "dimensions",
        dimensions: { width: 420, height: 260 },
        resizing: true,
        setAttributes: true,
      },
    ])
    const resized = changes.applyTo(nodes)
    expect(nodeRect(resized.find((n) => n.id === "t1")!)).toMatchObject({
      width: 420,
      height: 260,
    })
    const out = fromReactFlow(resized, edges)
    expect(out.nodes.find((n) => n.id === "t1")).toMatchObject({
      width: 420,
      height: 260,
    })
  })

  it("round-trips text node formatting fields without adding them to unstyled nodes", () => {
    const file = parseCanvas(
      JSON.stringify({
        nodes: [
          {
            id: "styled",
            type: "text",
            x: 10,
            y: 20,
            width: 240,
            height: 120,
            text: "Centered bold",
            color: "4",
            textAlign: "center",
            verticalAlign: "middle",
            fontWeight: "bold",
            textColor: "1",
          },
          {
            id: "plain",
            type: "text",
            x: 300,
            y: 20,
            width: 240,
            height: 120,
            text: "Plain",
          },
        ],
        edges: [],
      }),
    )

    const flow = toReactFlow(file)
    const out = fromReactFlow(flow.nodes, flow.edges)

    expect(out.nodes[0]).toMatchObject({
      id: "styled",
      type: "text",
      color: "4",
      textAlign: "center",
      verticalAlign: "middle",
      fontWeight: "bold",
      textColor: "1",
    })
    expect("textAlign" in out.nodes[1]).toBe(false)
    expect("verticalAlign" in out.nodes[1]).toBe(false)
    expect("fontWeight" in out.nodes[1]).toBe(false)
    expect("textColor" in out.nodes[1]).toBe(false)
  })

  it("reads and syncs Obsidian Advanced Canvas styleAttributes on nodes and edges", () => {
    const file = parseCanvas(
      JSON.stringify({
        nodes: [
          {
            id: "n1",
            type: "text",
            x: 0,
            y: 0,
            width: 200,
            height: 80,
            text: "Centered",
            styleAttributes: { textAlign: "center", shape: "parallelogram", customAttr: "keep" },
          },
          {
            id: "n2",
            type: "text",
            x: 300,
            y: 0,
            width: 200,
            height: 80,
            text: "Target",
          },
        ],
        edges: [
          {
            id: "e1",
            fromNode: "n1",
            toNode: "n2",
            styleAttributes: {
              pathfindingMethod: "square",
              path: "short-dashed",
              arrow: "outlined-diamond",
            },
          },
          {
            id: "e2",
            fromNode: "n2",
            toNode: "n1",
            styleAttributes: {
              pathfindingMethod: "direct",
              path: "dotted",
              arrow: "thin-triangle",
            },
          },
        ],
      }),
    )

    const flow = toReactFlow(file)
    expect(flow.nodes[0].data).toMatchObject({
      textAlign: "center",
      shape: "parallelogram",
    })
    expect(flow.edges[0].data).toMatchObject({
      pathStyle: "smoothstep",
      lineStyle: "dashed",
      arrowStyle: "diamond-outline",
    })
    expect(flow.edges[1].data).toMatchObject({
      pathStyle: "straight",
      lineStyle: "dotted",
      arrowStyle: "chevron",
    })

    const out = fromReactFlow(flow.nodes, flow.edges)
    expect(out.nodes[0]).toMatchObject({
      styleAttributes: { textAlign: "center", shape: "parallelogram", customAttr: "keep" },
    })
    expect(out.edges[0]).toMatchObject({
      styleAttributes: {
        pathfindingMethod: "square",
        path: "short-dashed",
        arrow: "outlined-diamond",
      },
    })
  })

  describe("styleAttributes fidelity", () => {
    const base = { x: 0, y: 0, width: 100, height: 50 }
    const canvas = () => ({
      nodes: [
        {
          id: "a",
          type: "text",
          ...base,
          text: "A",
          styleAttributes: { textAlign: "right", shape: "mystery-shape", other: [1] },
        },
        { id: "b", type: "text", ...base, x: 300, text: "B" },
      ],
      edges: [
        {
          id: "e1",
          fromNode: "a",
          toNode: "b",
          unknownKey: { k: 1 },
          styleAttributes: {
            arrow: "halved-triangle",
            path: "dashed",
            pathfindingMethod: "step",
            extra: "x",
          },
        },
        {
          id: "e2",
          fromNode: "b",
          toNode: "a",
          styleAttributes: { arrow: "future-arrow", path: "wavy", pathfindingMethod: "zigzag" },
        },
      ],
    })

    const sa = (el: unknown) => (el as { styleAttributes?: unknown }).styleAttributes

    function roundTrip(mutate?: (flow: ReturnType<typeof toReactFlow>) => void) {
      const flow = toReactFlow(parseCanvas(JSON.stringify(canvas())))
      mutate?.(flow)
      return fromReactFlow(flow.nodes, flow.edges)
    }

    it("keeps untouched styleAttributes and unknown values after editing another node", () => {
      const out = roundTrip((flow) => {
        flow.nodes[1].position = { x: 400, y: 10 }
      })
      expect(out.edges[0]).toMatchObject(canvas().edges[0])
      expect(out.edges[1]).toMatchObject(canvas().edges[1])
      expect(out.nodes[0]).toMatchObject(canvas().nodes[0])
      expect(out.edges[0]).not.toHaveProperty("pathStyle")
      expect(out.edges[0]).not.toHaveProperty("arrowStyle")
      expect(out.nodes[0]).not.toHaveProperty("textAlign")
    })

    it("shows an Obsidian-side change instead of a stale Amby top-level value", () => {
      const file = canvas() as unknown as Record<string, unknown[]>
      Object.assign(file.edges[0] as object, { lineStyle: "solid", pathStyle: "bezier" })
      Object.assign(file.nodes[0] as object, { textAlign: "left" })
      const flow = toReactFlow(parseCanvas(JSON.stringify(file)))
      expect(flow.edges[0].data).toMatchObject({ lineStyle: "dashed", pathStyle: "step" })
      expect(flow.nodes[0].data).toMatchObject({ textAlign: "right" })
      const out = fromReactFlow(flow.nodes, flow.edges)
      expect(out.edges[0]).toMatchObject({
        lineStyle: "solid",
        pathStyle: "bezier",
        styleAttributes: (canvas().edges[0] as { styleAttributes: unknown }).styleAttributes,
      })
      expect(out.nodes[0]).toMatchObject({
        textAlign: "left",
        styleAttributes: (canvas().nodes[0] as { styleAttributes: unknown }).styleAttributes,
      })
    })

    it("does not revive a legacy style after clearing a mixed-format choice", () => {
      const file = canvas()
      Object.assign(file.edges[0], {
        lineStyle: "dashed",
        arrowStyle: "diamond",
        pathStyle: "step",
        styleAttributes: { extra: true },
      })
      Object.assign(file.nodes[0], {
        textAlign: "right",
        shape: "diamond",
        styleAttributes: { extra: true },
      })
      const flow = toReactFlow(parseCanvas(JSON.stringify(file)))
      Object.assign(flow.edges[0].data!, {
        lineStyle: "solid",
        arrowStyle: undefined,
        pathStyle: undefined,
      })
      Object.assign(flow.nodes[0].data, { textAlign: undefined, shape: "rectangle" })
      const out = fromReactFlow(flow.nodes, flow.edges)
      const reopened = toReactFlow(parseCanvas(JSON.stringify(out)))
      for (const key of ["lineStyle", "arrowStyle", "pathStyle"])
        expect(reopened.edges[0].data).not.toHaveProperty(key)
      for (const key of ["shape", "textAlign"])
        expect(reopened.nodes[0].data).not.toHaveProperty(key)
      expect(sa(out.edges[0])).toEqual({ extra: true })
      expect(sa(out.nodes[0])).toEqual({ extra: true })
      expect(flow.nodes[0].data.__canvasExtras).toMatchObject({
        shape: "diamond",
        textAlign: "right",
      })
    })

    it("writes a user style change only into styleAttributes", () => {
      const out = roundTrip((flow) => {
        const d = flow.edges[0].data as Record<string, unknown>
        d.lineStyle = "dotted"
        d.arrowStyle = "diamond-outline"
        const n = flow.nodes[0].data as Record<string, unknown>
        n.textAlign = "center"
      })
      expect(sa(out.edges[0])).toEqual({
        arrow: "outlined-diamond",
        path: "dotted",
        pathfindingMethod: "step",
        extra: "x",
      })
      expect(out.edges[0]).not.toHaveProperty("lineStyle")
      expect(out.edges[0]).not.toHaveProperty("arrowStyle")
      expect(sa(out.nodes[0])).toEqual({
        textAlign: "center",
        shape: "mystery-shape",
        other: [1],
      })
      expect(out.nodes[0]).not.toHaveProperty("textAlign")
    })

    it("keeps top-level style keys for elements without styleAttributes", () => {
      const flow = toReactFlow(
        parseCanvas(
          JSON.stringify({
            nodes: [],
            edges: [{ id: "e", fromNode: "a", toNode: "b" }],
          }),
        ),
      )
      ;(flow.edges[0].data as Record<string, unknown>).lineStyle = "dotted"
      const out = fromReactFlow(flow.nodes, flow.edges)
      expect(out.edges[0]).toMatchObject({ lineStyle: "dotted" })
      expect(out.edges[0]).not.toHaveProperty("styleAttributes")
    })
  })

  it("produces arrowclosed edge markers matching MarkerType.ArrowClosed", () => {
    const marker = arrowMarker("arrow", "#336699")
    expect(marker).toEqual({
      type: "arrowclosed",
      color: "#336699",
      width: 18,
      height: 18,
    })
    expect(marker?.type).toBe(MarkerType.ArrowClosed)
    expect(arrowMarker("none", "#336699")).toBeUndefined()

    const flow = toReactFlow(
      parseCanvas(
        JSON.stringify({
          nodes: [],
          edges: [{ id: "e1", fromNode: "a", toNode: "b", color: "#336699" }],
        }),
      ),
    )
    expect(flow.edges[0].markerEnd).toEqual({
      type: MarkerType.ArrowClosed,
      color: "#336699",
      width: 18,
      height: 18,
    })
    expect(flow.edges[0].markerStart).toBeUndefined()
  })
})
