import { describe, expect, it } from "vitest"
import {
  createDefaultSketch,
  displayBackground,
  isSketchPath,
  parseSketch,
  serializeSketch,
  serializeSketchWithTemplate,
  sketchTemplateOf,
  validateAndSerializeSketch,
} from "./sketch-format"

describe("sketch-format", () => {
  it("creates a valid default sketch document", () => {
    const defaultDoc = createDefaultSketch()
    expect(defaultDoc.type).toBe("excalidraw")
    expect(defaultDoc.version).toBe(2)
    expect(defaultDoc.elements).toEqual([])
    expect(defaultDoc.appState.viewBackgroundColor).toBe("#ffffff")
    expect(defaultDoc.files).toEqual({})
  })

  it("parses empty, null, or invalid JSON into default sketch", () => {
    expect(parseSketch("")).toEqual(createDefaultSketch())
    expect(parseSketch(null)).toEqual(createDefaultSketch())
    expect(parseSketch(undefined)).toEqual(createDefaultSketch())
    expect(parseSketch("{ invalid json")).toEqual(createDefaultSketch())
    expect(parseSketch("[]")).toEqual(createDefaultSketch())
    expect(parseSketch("123")).toEqual(createDefaultSketch())
  })

  it("parses and normalizes valid Excalidraw JSON", () => {
    const input = JSON.stringify({
      type: "excalidraw",
      version: 2,
      source: "https://excalidraw.com",
      elements: [{ id: "elem-1", type: "rectangle", x: 10, y: 20, width: 100, height: 50 }],
      appState: { viewBackgroundColor: "#000000" },
      files: { "file-1": { mimeType: "image/png" } },
      customMeta: "preserved",
    })

    const parsed = parseSketch(input)
    expect(parsed.type).toBe("excalidraw")
    expect(parsed.elements).toHaveLength(1)
    expect(parsed.elements[0].id).toBe("elem-1")
    expect(parsed.appState.viewBackgroundColor).toBe("#000000")
    expect(parsed.files["file-1"]).toBeDefined()
    expect(parsed.customMeta).toBe("preserved")
  })

  it("validates and serializes cleanly with round-trip preservation", () => {
    const raw = JSON.stringify(
      {
        type: "excalidraw",
        version: 2,
        source: "amby-notes",
        elements: [{ id: "e1", type: "ellipse", x: 5, y: 15 }],
        appState: { viewBackgroundColor: "#fafafa" },
        files: {},
        customProp: 42,
      },
      null,
      2,
    )

    const serialized = validateAndSerializeSketch(raw)
    expect(serialized.endsWith("\n")).toBe(true)
    const reparsed = JSON.parse(serialized)
    expect(reparsed.customProp).toBe(42)
    expect(reparsed.elements[0].type).toBe("ellipse")
    expect(reparsed.appState.viewBackgroundColor).toBe("#fafafa")
  })

  it("rejects invalid or corrupted JSON in validateAndSerializeSketch", () => {
    expect(() => validateAndSerializeSketch("not json")).toThrow("valid JSON")
    expect(() => validateAndSerializeSketch("null")).toThrow("JSON object")
    expect(() => validateAndSerializeSketch("[1, 2, 3]")).toThrow("JSON object")
    expect(() => validateAndSerializeSketch(JSON.stringify({ elements: "not an array" }))).toThrow(
      "elements must be an array",
    )
    expect(() => validateAndSerializeSketch(JSON.stringify({ appState: "not an object" }))).toThrow(
      "appState must be an object",
    )
    expect(() => validateAndSerializeSketch(JSON.stringify({ files: 123 }))).toThrow(
      "files must be an object",
    )
  })

  it("serializes sketch state into string cleanly", () => {
    const serialized = serializeSketch({
      elements: [{ id: "arrow-1", type: "arrow" }],
      appState: { viewBackgroundColor: "#ffffff", collaboratorCount: 0 },
      files: {},
      extra: "ok",
    })
    const parsed = JSON.parse(serialized)
    expect(parsed.type).toBe("excalidraw")
    expect(parsed.elements).toHaveLength(1)
    expect(parsed.extra).toBe("ok")
  })

  it("strips runtime-only and non-serializable fields from appState", () => {
    const serialized = serializeSketch({
      elements: [],
      appState: {
        viewBackgroundColor: "#121212",
        gridSize: 20,
        collaborators: new Map([["socket-1", { username: "Alice" }]]),
        followedBy: new Set(["socket-2"]),
        zoom: { value: 1.5 },
        scrollX: 100,
        scrollY: 200,
        selectionElement: { id: "sel-1" },
        activeTool: { type: "selection" },
        width: 1440,
        height: 900,
        theme: "dark",
        viewModeEnabled: true,
        currentItemStrokeColor: "#1e1e1e",
        currentItemStrokeWidth: 2,
      },
    })
    const parsed = JSON.parse(serialized)
    expect(parsed.appState.viewBackgroundColor).toBe("#121212")
    expect(parsed.appState.gridSize).toBe(20)
    expect(parsed.appState.collaborators).toBeUndefined()
    expect(parsed.appState.followedBy).toBeUndefined()
    expect(parsed.appState.zoom).toBeUndefined()
    expect(parsed.appState.scrollX).toBeUndefined()
    expect(parsed.appState.selectionElement).toBeUndefined()
    expect(parsed.appState.width).toBeUndefined()
    expect(parsed.appState.theme).toBeUndefined()
    expect(parsed.appState.viewModeEnabled).toBeUndefined()
    expect(parsed.appState.currentItemStrokeColor).toBeUndefined()
    expect(parsed.appState.currentItemStrokeWidth).toBeUndefined()
  })

  it("strips collaborators when parsing corrupted input JSON", () => {
    const corruptedInput = JSON.stringify({
      type: "excalidraw",
      version: 2,
      elements: [],
      appState: {
        viewBackgroundColor: "#ffffff",
        collaborators: {},
        zoom: { value: 1 },
      },
      files: {},
    })
    const parsed = parseSketch(corruptedInput)
    expect(parsed.appState.viewBackgroundColor).toBe("#ffffff")
    expect(parsed.appState.collaborators).toBeUndefined()
    expect(parsed.appState.zoom).toBeUndefined()

    const revalidated = validateAndSerializeSketch(corruptedInput)
    const reparsed = JSON.parse(revalidated)
    expect(reparsed.appState.collaborators).toBeUndefined()
  })
})

describe("a sketch file with a byte order mark (SAVE-01)", () => {
  it("reads like the same file without it", () => {
    const plain = '{"type":"excalidraw","version":2,"elements":[],"appState":{},"files":{}}'
    expect(validateAndSerializeSketch("\uFEFF" + plain)).toBe(validateAndSerializeSketch(plain))
  })
})

describe("round trip through the editor (CRE-01)", () => {
  const original = {
    type: "excalidraw",
    version: 2,
    source: "https://excalidraw.com",
    futureField: { keep: ["me"] },
    elements: [{ id: "e1", type: "rectangle", x: 1, y: 2, customElementField: "x" }],
    appState: { viewBackgroundColor: "#ffffff", gridSize: null },
    files: {},
    trailing: 7,
  }

  /** What the editor emits after the person moved an element: only its own state. */
  const editorState = (bg: unknown) => ({
    elements: [{ id: "e1", type: "rectangle", x: 50, y: 2, customElementField: "x" }],
    appState: { viewBackgroundColor: bg, gridSize: null, scrollX: 5 },
    files: {},
  })

  it("keeps unknown top-level fields and the original source after an edit", () => {
    const template = sketchTemplateOf(parseSketch(JSON.stringify(original)))
    const saved = JSON.parse(serializeSketchWithTemplate(editorState("transparent"), template))
    expect(saved.futureField).toEqual({ keep: ["me"] })
    expect(saved.trailing).toBe(7)
    expect(saved.source).toBe("https://excalidraw.com")
    expect(saved.type).toBe("excalidraw")
    expect(saved.version).toBe(2)
    expect(saved.elements[0].x).toBe(50)
    expect(saved.elements[0].customElementField).toBe("x")
    expect(saved.appState.scrollX).toBeUndefined()
  })

  it("does not write the display-only transparent background to disk", () => {
    const parsed = parseSketch(JSON.stringify(original))
    expect(displayBackground(parsed.appState.viewBackgroundColor)).toBe("transparent")
    const template = sketchTemplateOf(parsed)
    const saved = JSON.parse(serializeSketchWithTemplate(editorState("transparent"), template))
    expect(saved.appState.viewBackgroundColor).toBe("#ffffff")
  })

  it("writes a background the person chose, and keeps it afterwards", () => {
    const template = sketchTemplateOf(parseSketch(JSON.stringify(original)))
    const chosen = JSON.parse(serializeSketchWithTemplate(editorState("#ffec99"), template))
    expect(chosen.appState.viewBackgroundColor).toBe("#ffec99")
    const later = JSON.parse(serializeSketchWithTemplate(editorState("transparent"), template))
    expect(later.appState.viewBackgroundColor).toBe("transparent")
  })

  it("leaves a non-default stored background untouched", () => {
    const raw = { ...original, appState: { viewBackgroundColor: "#121212" } }
    const parsed = parseSketch(JSON.stringify(raw))
    expect(displayBackground(parsed.appState.viewBackgroundColor)).toBe("#121212")
    const saved = JSON.parse(
      serializeSketchWithTemplate(editorState("#121212"), sketchTemplateOf(parsed)),
    )
    expect(saved.appState.viewBackgroundColor).toBe("#121212")
  })
})

describe("Obsidian .excalidraw.md support", () => {
  // Generated by Pieroxy's lz-string compressToBase64 for Unicode + emoji Excalidraw JSON
  const LZ_VECTOR =
    "N4IgLgngDgpiBcIYA8DGBDANgSwCYCd0B3EAGhADcZ8BnbAewDsEAmcmTGAWxkbBoQBtUHgQgAjGXAowYwPgggARBAHCCAmEECsIICEQAASAeECUKtgXg3AAXtaAZFoBSAZQDyAOQCEIAL4BdcuihRrYdGDh4UApsGCIAIXRUAGsAc3x6AFdGXABhekx6fDEAYgAzAsLXcjzsTgEglxcgA=="

  const obsidianMd = [
    "---",
    "excalidraw-plugin: parsed",
    "tags: [excalidraw]",
    "---",
    "==⚠  Switch to EXCALIDRAW VIEW in the MORE OPTIONS menu of this document. ⚠==",
    "",
    "# Text Elements",
    "Привет мир ^abc123",
    "",
    "%%",
    "# Drawing",
    "## Drawing",
    "```compressed-json",
    LZ_VECTOR.slice(0, 80),
    LZ_VECTOR.slice(80),
    "```",
    "%%",
    "",
  ].join("\n")

  it("recognizes .excalidraw and .excalidraw.md paths", () => {
    expect(isSketchPath("/vault/Board.excalidraw")).toBe(true)
    expect(isSketchPath("/vault/Доска.excalidraw.md")).toBe(true)
    expect(isSketchPath("/vault/Note.md")).toBe(false)
    expect(isSketchPath(null)).toBe(false)
  })

  it("decompresses and parses Obsidian compressed-json .excalidraw.md files", () => {
    const parsed = parseSketch(obsidianMd)
    expect(parsed.type).toBe("excalidraw")
    expect(parsed.elements).toHaveLength(1)
    expect(parsed.elements[0]).toMatchObject({ id: "1", text: "Привет мир 🚀 & JSON!" })
  })

  it("round-trips edits back into the Markdown envelope preserving frontmatter and comments", () => {
    const parsed = parseSketch(obsidianMd)
    const template = sketchTemplateOf(parsed, "#ffffff", obsidianMd)
    expect(template.obsidianEnvelope?.encoding).toBe("compressed-json")

    const savedMd = serializeSketchWithTemplate(
      {
        elements: [{ id: "1", text: "Обновлённый текст ✨" }],
        appState: { viewBackgroundColor: "transparent", gridSize: null },
        files: {},
      },
      template,
    )

    expect(savedMd).toContain("excalidraw-plugin: parsed")
    expect(savedMd).toContain("Привет мир ^abc123")
    expect(savedMd).toContain("```compressed-json\n")
    expect(savedMd.endsWith("```\n%%\n")).toBe(true)

    // Validates cleanly and re-parses to the edited element
    expect(validateAndSerializeSketch(savedMd)).toBe(savedMd)
    const reparsed = parseSketch(savedMd)
    expect(reparsed.elements[0]).toMatchObject({ id: "1", text: "Обновлённый текст ✨" })
  })

  it("supports uncompressed json fences in .excalidraw.md files", () => {
    const plainMd = [
      "---",
      "excalidraw-plugin: parsed",
      "---",
      "## Drawing",
      "```json",
      '{"type":"excalidraw","version":2,"elements":[{"id":"r1","type":"rectangle"}],"appState":{},"files":{}}',
      "```",
      "%%",
    ].join("\n")

    const parsed = parseSketch(plainMd)
    expect(parsed.elements).toHaveLength(1)
    expect(parsed.elements[0].id).toBe("r1")
    expect(validateAndSerializeSketch(plainMd)).toBe(plainMd)
  })
})
