import { describe, expect, it } from "vitest"
import { parseMermaidFlowchart, convertMermaidToCanvas } from "./canvas-mermaid"
import type { TextNodeData } from "@/lib/canvas-format"

describe("canvas-mermaid", () => {
  it("parses simple flowchart TD with 2 nodes and arrow", () => {
    const code = `
flowchart TD
  A[Start] --> B[End]
`
    const parsed = parseMermaidFlowchart(code)
    expect(parsed.isValid).toBe(true)
    expect(parsed.direction).toBe("TD")
    expect(parsed.nodes.size).toBe(2)
    expect(parsed.nodes.get("A")?.label).toBe("Start")
    expect(parsed.nodes.get("B")?.label).toBe("End")
    expect(parsed.edges).toHaveLength(1)
    expect(parsed.edges[0].source).toBe("A")
    expect(parsed.edges[0].target).toBe("B")
    expect(parsed.edges[0].arrow).toBe("arrow")
  })

  it("parses different node shapes", () => {
    const code = `
flowchart LR
  a(Rounded) --> b([Stadium])
  b --> c[[Subroutine]]
  c --> d[(Cylinder)]
  d --> e((Circle))
  e --> f>Flag]
`
    const parsed = parseMermaidFlowchart(code)
    expect(parsed.isValid).toBe(true)
    expect(parsed.direction).toBe("LR")
    expect(parsed.nodes.get("a")?.shape).toBe("rounded")
    expect(parsed.nodes.get("b")?.shape).toBe("stadium")
    expect(parsed.nodes.get("c")?.shape).toBe("subroutine")
    expect(parsed.nodes.get("d")?.shape).toBe("cylinder")
    expect(parsed.nodes.get("e")?.shape).toBe("circle")
    expect(parsed.nodes.get("f")?.shape).toBe("asymmetric")
  })

  it("parses labeled edges", () => {
    const code = `
flowchart TD
  A[Choice] -->|Yes| B[Proceed]
  A -->|No| C[Cancel]
`
    const parsed = parseMermaidFlowchart(code)
    expect(parsed.isValid).toBe(true)
    expect(parsed.edges).toHaveLength(2)
    expect(parsed.edges[0].label).toBe("Yes")
    expect(parsed.edges[1].label).toBe("No")
  })

  it("reads arrows and quotes that macOS has replaced while typing", () => {
    const code =
      "flowchart LR\nA[\u201cOne, two\u201d] \u2014> B \u2014> C[Done]\nC \u2014- D \u2013> E"
    const parsed = parseMermaidFlowchart(code)
    expect(parsed.isValid).toBe(true)
    expect([...parsed.nodes.values()].map((node) => node.label)).toEqual([
      "One, two",
      "B",
      "Done",
      "D",
      "E",
    ])
    expect(parsed.edges.map((edge) => edge.arrow)).toEqual(["arrow", "arrow", "none", "arrow"])
  })

  it("keeps a dash that belongs to a label", () => {
    const parsed = parseMermaidFlowchart(
      "flowchart TD\nA[One \u2014 two] -->|yes \u2014 no| B(x \u2013 y)",
    )
    expect(parsed.isValid).toBe(true)
    expect(parsed.nodes.get("A")?.label).toBe("One \u2014 two")
    expect(parsed.nodes.get("B")?.label).toBe("x \u2013 y")
    expect(parsed.edges[0].label).toBe("yes \u2014 no")
  })

  it("reads statements divided by semicolons on one line", () => {
    const result = parseMermaidFlowchart('graph LR; A["One; two"] --> B[Two]; B --> C;')
    expect(result.isValid).toBe(true)
    expect(result.direction).toBe("LR")
    expect(result.edges).toHaveLength(2)
    expect(result.nodes.get("A")?.label).toBe("One; two")
  })

  it("keeps a semicolon in a comment or a link and names the line of a bad statement", () => {
    const text = 'graph TD;\n%% one; two!\nclick A "https://example.com/a;b"\nA --> B; B ~> C'
    expect(parseMermaidFlowchart(text).diagnostics).toEqual([
      { kind: "skipped", line: 3, construct: "click", severity: "warning" },
      { kind: "badLine", line: 4, severity: "error" },
    ])
  })

  it("does not take two nodes with an unknown arrow for one node", () => {
    for (const line of ["A[One] ~> C[Done]", "A(One) ~> C(Done)", "A((One)) ~> C((Done))"]) {
      const parsed = parseMermaidFlowchart(`flowchart LR\n${line}`)
      expect(parsed.isValid, line).toBe(false)
      expect(parsed.diagnostics).toEqual([{ kind: "badLine", line: 2, severity: "error" }])
    }
    expect(parseMermaidFlowchart('flowchart LR\nA["[x] and [y]"]').nodes.get("A")?.label).toBe(
      "[x] and [y]",
    )
  })

  it("handles unsupported constructs with warnings without failing valid parts", () => {
    const code = `
flowchart TD
  subgraph Cluster
    A[Start] --> B[End]
  end
`
    const parsed = parseMermaidFlowchart(code)
    expect(parsed.diagnostics.some((d) => d.severity === "warning")).toBe(true)
    // The inner edge A --> B is still captured
    expect(parsed.nodes.has("A")).toBe(true)
    expect(parsed.nodes.has("B")).toBe(true)
  })

  it("converts parsed flowchart to canvas nodes and edges with layout", () => {
    const code = `
flowchart LR
  A[Source] -->|data| B[Target]
`
    const parsed = parseMermaidFlowchart(code)
    const canvasGraph = convertMermaidToCanvas(parsed, { x: 100, y: 100 })
    expect(canvasGraph.nodes).toHaveLength(2)
    expect(canvasGraph.edges).toHaveLength(1)
    expect(canvasGraph.edges[0].data?.label).toBe("data")

    // In LR layout, Target should be to the right of Source
    const sourceNode = canvasGraph.nodes.find((n) => (n.data as TextNodeData).text === "Source")!
    const targetNode = canvasGraph.nodes.find((n) => (n.data as TextNodeData).text === "Target")!
    expect(sourceNode.position.x).toBeLessThan(targetNode.position.x)
  })

  it("keeps every step of a chain and the labels of its arrows", () => {
    const parsed = parseMermaidFlowchart(
      "flowchart TD\n  A[One] --> B -->|yes| C -- no --> D ==> E;",
    )
    expect(parsed.diagnostics).toEqual([])
    expect([...parsed.nodes.keys()]).toEqual(["A", "B", "C", "D", "E"])
    expect(parsed.edges.map((e) => [e.source, e.target, e.label])).toEqual([
      ["A", "B", undefined],
      ["B", "C", "yes"],
      ["C", "D", "no"],
      ["D", "E", undefined],
    ])
  })

  it("accepts a header without a direction and quoted labels", () => {
    const parsed = parseMermaidFlowchart('graph\n  A["Start (here)"] --- B')
    expect(parsed.isValid).toBe(true)
    expect([...parsed.nodes.values()].map((n) => n.label)).toEqual(["Start (here)", "B"])
    expect(parsed.edges[0].arrow).toBe("none")
  })

  it.each(["pie", "hello", "sequenceDiagram\n  Alice->>Bob: Hi"])(
    "refuses text that is not a flowchart: %s",
    (code) => {
      const parsed = parseMermaidFlowchart(code)
      expect(parsed.isValid).toBe(false)
      expect(parsed.diagnostics).toEqual([{ kind: "notFlowchart", line: 1, severity: "error" }])
    },
  )

  it("puts the diagram around the given centre", () => {
    const parsed = parseMermaidFlowchart("flowchart LR\n  A --> B\n  A --> C")
    const { nodes } = convertMermaidToCanvas(parsed, { x: 100, y: 50 })
    const left = Math.min(...nodes.map((n) => n.position.x))
    const right = Math.max(...nodes.map((n) => n.position.x + n.width!))
    const top = Math.min(...nodes.map((n) => n.position.y))
    const bottom = Math.max(...nodes.map((n) => n.position.y + n.height!))
    expect(Math.abs((left + right) / 2 - 100)).toBeLessThanOrEqual(1)
    expect(Math.abs((top + bottom) / 2 - 50)).toBeLessThanOrEqual(1)
  })

  it("does not take a node named like a keyword for one", () => {
    const parsed = parseMermaidFlowchart(
      "flowchart TD\n  class-1 --> Style\n  Style --> B\n  style B fill:#fff",
    )
    expect(parsed.edges).toHaveLength(2)
    expect(parsed.diagnostics).toEqual([
      { kind: "skipped", line: 4, construct: "style", severity: "warning" },
    ])
  })
})
