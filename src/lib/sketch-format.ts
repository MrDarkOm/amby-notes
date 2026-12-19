// ── Excalidraw file format schema and serialization helpers ──────────────────
// Conforms to Excalidraw v2 schema, and also supports Obsidian Excalidraw's
// `.excalidraw.md` Markdown wrapper (`compressed-json` and `json` fences).

import { compressToBase64, decompressFromBase64 } from "./lz-string-base64"

export function isSketchPath(path: string | null | undefined): boolean {
  if (!path) return false
  return path.endsWith(".excalidraw") || path.endsWith(".excalidraw.md")
}

export interface ObsidianExcalidrawEnvelope {
  prefix: string
  suffix: string
  encoding: "compressed-json" | "json"
  eol: "\r\n" | "\n"
}

const OBSIDIAN_FENCE_RE = /```(compressed-json|json)(\r?\n)([\s\S]*?)(\r?\n)```/

/**
 * Extracts the drawing code block from an Obsidian `.excalidraw.md` file while
 * preserving the exact surrounding Markdown (frontmatter, text elements, comments).
 */
export function extractObsidianExcalidrawBlock(
  raw: string,
): { envelope: ObsidianExcalidrawEnvelope; payload: string } | null {
  const trimmed = raw.replace(/^\uFEFF/u, "").trimStart()
  if (trimmed.startsWith("{")) return null

  const drawingHeadingIdx = raw.search(/^##\s+Drawing\s*$/m)
  const searchStart = drawingHeadingIdx >= 0 ? drawingHeadingIdx : 0
  const slice = raw.slice(searchStart)
  const match = OBSIDIAN_FENCE_RE.exec(slice)
  if (!match) return null

  const encoding = match[1] as "compressed-json" | "json"
  // Outside a `## Drawing` heading, only accept plain `json` if the file declares excalidraw-plugin
  if (drawingHeadingIdx < 0 && encoding === "json" && !raw.includes("excalidraw-plugin")) {
    return null
  }

  const fenceOpenLen = 3 + match[1].length + match[2].length
  const payloadStart = searchStart + match.index + fenceOpenLen
  const payloadEnd = payloadStart + match[3].length
  const eol: "\r\n" | "\n" = raw.includes("\r\n") ? "\r\n" : "\n"

  return {
    payload: match[3],
    envelope: {
      prefix: raw.slice(0, payloadStart),
      suffix: raw.slice(payloadEnd),
      encoding,
      eol,
    },
  }
}

function decodeObsidianPayload(
  payload: string,
  encoding: "compressed-json" | "json",
): string | null {
  if (encoding === "compressed-json") {
    const cleaned = payload.replace(/\s+/g, "")
    if (!cleaned) return null
    return decompressFromBase64(cleaned)
  }
  return payload
}

function encodeObsidianPayload(
  json: string,
  encoding: "compressed-json" | "json",
  eol: "\r\n" | "\n",
): string {
  if (encoding === "compressed-json") {
    const compressed = compressToBase64(json)
    const chunks: string[] = []
    for (let i = 0; i < compressed.length; i += 256) {
      chunks.push(compressed.slice(i, i + 256))
    }
    return chunks.join(eol)
  }
  return json.trimEnd()
}

export interface ExcalidrawFile {
  type: "excalidraw"
  version: number
  source: string
  elements: readonly Record<string, unknown>[]
  appState: Record<string, unknown>
  files: Record<string, unknown>
  [key: string]: unknown
}

export function createDefaultSketch(): ExcalidrawFile {
  return {
    type: "excalidraw",
    version: 2,
    source: "amby-notes",
    elements: [],
    appState: {
      viewBackgroundColor: "#ffffff",
      gridSize: null,
    },
    files: {},
  }
}

const RUNTIME_APP_STATE_KEYS = new Set([
  "collaborators",
  "followedBy",
  "selectedElementIds",
  "hoveredElementIds",
  "selectedGroupIds",
  "selectedLinearElement",
  "selectionElement",
  "selectedElementsAreBeingDragged",
  "previousSelectedElementIds",
  "editingTextElement",
  "editingLinearElement",
  "editingGroupId",
  "editingFrame",
  "activeTool",
  "activeEmbeddable",
  "cursorButton",
  "resizingElement",
  "elementsToHighlight",
  "frameToHighlight",
  "snapLines",
  "originSnapOffset",
  "userToFollow",
  "toast",
  "contextMenu",
  "openMenu",
  "openPopup",
  "openSidebar",
  "openDialog",
  "pasteDialog",
  "searchMatches",
  "width",
  "height",
  "offsetLeft",
  "offsetTop",
  "scrollX",
  "scrollY",
  "scrolledOutside",
  "zoom",
  "isLoading",
  "isResizing",
  "isRotating",
  "isCropping",
  "croppingElementId",
  "lastPointerDownWith",
  "multiElement",
  "suggestedBindings",
  "startBoundElement",
  "pendingImageElementId",
  "showHyperlinkPopup",
  "stats",
  "errorMessage",
  "fileHandle",
  "theme",
  "viewModeEnabled",
  "zenModeEnabled",
  "gridModeEnabled",
  "objectsSnapModeEnabled",
  "defaultSidebarDockedPreference",
  "penMode",
  "penDetected",
  "invertMode",
  "autoPan",
  "autoPanSpeed",
])

/**
 * Sanitizes appState by removing runtime-only and non-serializable fields.
 * Preserves document-level presentation options (viewBackgroundColor, gridSize, gridStep, etc.).
 */
function sanitizeAppState(
  appState: Record<string, unknown> | null | undefined,
): Record<string, unknown> {
  const result: Record<string, unknown> = {
    viewBackgroundColor: "#ffffff",
    gridSize: null,
  }
  if (!appState || typeof appState !== "object" || Array.isArray(appState)) {
    return result
  }
  for (const [key, value] of Object.entries(appState)) {
    if (RUNTIME_APP_STATE_KEYS.has(key)) {
      continue
    }
    if (key.startsWith("currentItem") || key.startsWith("previous")) {
      continue
    }
    if (typeof value === "function" || typeof value === "symbol") {
      continue
    }
    // Prevent non-serializable Map/Set instances from polluting the plain object
    if (value instanceof Map || value instanceof Set) {
      continue
    }
    result[key] = value
  }
  return result
}

/**
 * Tolerant parser for Excalidraw JSON and Obsidian `.excalidraw.md` files.
 * Returns a valid Excalidraw document even if the input is empty or malformed.
 */
export function parseSketch(json: string | null | undefined): ExcalidrawFile {
  if (!json || !json.trim()) return createDefaultSketch()
  try {
    let rawJson = json
    const obsidian = extractObsidianExcalidrawBlock(json)
    if (obsidian) {
      const decoded = decodeObsidianPayload(obsidian.payload, obsidian.envelope.encoding)
      if (!decoded) return createDefaultSketch()
      rawJson = decoded
    }
    const data = JSON.parse(rawJson.replace(/^\uFEFF/u, "")) as Partial<ExcalidrawFile> &
      Record<string, unknown>
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      return createDefaultSketch()
    }
    const elements = Array.isArray(data.elements) ? data.elements : []
    const appState = sanitizeAppState(
      data.appState && typeof data.appState === "object" && !Array.isArray(data.appState)
        ? (data.appState as Record<string, unknown>)
        : null,
    )
    const files =
      data.files && typeof data.files === "object" && !Array.isArray(data.files)
        ? (data.files as Record<string, unknown>)
        : {}

    const {
      elements: _e,
      appState: _a,
      files: _f,
      type = "excalidraw",
      version = 2,
      source = "amby-notes",
      ...unknownFields
    } = data

    return {
      type: (type as "excalidraw") || "excalidraw",
      version: typeof version === "number" ? version : 2,
      source: typeof source === "string" ? source : "amby-notes",
      elements,
      appState,
      files,
      ...unknownFields,
    }
  } catch {
    return createDefaultSketch()
  }
}

/**
 * Strict validator and serializer for disk persistence.
 * Rejects corrupt input so bad editor output never replaces a valid on-disk sketch.
 * Carries unknown top-level fields through untouched for format preservation.
 */
export function validateAndSerializeSketch(json: string): string {
  const obsidian = extractObsidianExcalidrawBlock(json)
  let rawJson = json
  if (obsidian) {
    const decoded = decodeObsidianPayload(obsidian.payload, obsidian.envelope.encoding)
    if (!decoded) {
      throw new Error("Obsidian Excalidraw compressed-json payload could not be decompressed")
    }
    rawJson = decoded
  }

  let data: unknown
  try {
    // A byte order mark is not JSON. The file write puts the BOM back from the file on disk.
    data = JSON.parse(rawJson.replace(/^\uFEFF/u, ""))
  } catch {
    throw new Error("Sketch content must be valid JSON")
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("Sketch content must be a JSON object")
  }
  const file = data as Partial<ExcalidrawFile> & Record<string, unknown>

  // Elements, appState, files must be structurally sound if present
  if (file.elements !== undefined && !Array.isArray(file.elements)) {
    throw new Error("Sketch elements must be an array")
  }
  if (
    file.appState !== undefined &&
    (typeof file.appState !== "object" || Array.isArray(file.appState) || file.appState === null)
  ) {
    throw new Error("Sketch appState must be an object")
  }
  if (
    file.files !== undefined &&
    (typeof file.files !== "object" || Array.isArray(file.files) || file.files === null)
  ) {
    throw new Error("Sketch files must be an object")
  }

  // Preserve Obsidian `.excalidraw.md` Markdown wrapper verbatim once the inner JSON is validated.
  if (obsidian) {
    return json
  }

  const elements = file.elements ?? []
  const appState = sanitizeAppState(file.appState as Record<string, unknown> | undefined)
  const files = file.files ?? {}
  const type = file.type || "excalidraw"
  const version = typeof file.version === "number" ? file.version : 2
  const source = typeof file.source === "string" ? file.source : "amby-notes"

  const {
    elements: _e,
    appState: _a,
    files: _f,
    type: _t,
    version: _v,
    source: _s,
    ...unknownFields
  } = file

  const canonical: ExcalidrawFile = {
    type: type as "excalidraw",
    version,
    source,
    elements,
    appState,
    files,
    ...unknownFields,
  }

  return JSON.stringify(canonical, null, 2) + "\n"
}

/**
 * Serializes Excalidraw state into a canonical JSON string.
 */
export function serializeSketch(data: {
  elements?: readonly Record<string, unknown>[]
  appState?: Record<string, unknown>
  files?: Record<string, unknown>
  [key: string]: unknown
}): string {
  const elements = data.elements ?? []
  const appState = sanitizeAppState(data.appState)
  const files = data.files ?? {}
  const {
    elements: _e,
    appState: _a,
    files: _f,
    type = "excalidraw",
    version = 2,
    source = "amby-notes",
    ...unknown
  } = data

  const canonical: ExcalidrawFile = {
    type: (type as "excalidraw") || "excalidraw",
    version: typeof version === "number" ? version : 2,
    source: typeof source === "string" ? source : "amby-notes",
    elements,
    appState,
    files,
    ...unknown,
  }

  return JSON.stringify(canonical, null, 2) + "\n"
}

/**
 * What the file had besides the live scene: top-level fields the editor does not own (including
 * the original `type`, `version` and `source`) and the stored canvas background. The editor keeps
 * one per open file so the first edit does not drop another program's fields.
 */
export interface SketchTemplate {
  /** Top-level fields other than `elements`, `appState` and `files`, in file order. */
  extras: Record<string, unknown>
  /** True while the editor shows the default white background as `transparent`. */
  backgroundShownAsTransparent: boolean
  /** The background stored in the file; written back while it is shown as `transparent`. */
  storedBackground: unknown
  /** Present when the source file is an Obsidian `.excalidraw.md` Markdown wrapper. */
  obsidianEnvelope?: ObsidianExcalidrawEnvelope
}

/** The editor shows the default white background as transparent so the theme background shows. */
const SKETCH_DISPLAY_TRANSPARENT = "transparent"

export function sketchTemplateOf(
  sketch: ExcalidrawFile,
  defaultBackground: string = "#ffffff",
  rawSource?: string,
): SketchTemplate {
  const { elements: _e, appState: _a, files: _f, ...extras } = sketch
  const stored = sketch.appState.viewBackgroundColor
  const obsidian = rawSource ? extractObsidianExcalidrawBlock(rawSource) : null
  return {
    extras,
    storedBackground: stored,
    backgroundShownAsTransparent: !stored || stored === defaultBackground,
    ...(obsidian ? { obsidianEnvelope: obsidian.envelope } : {}),
  }
}

/** The background the editor should display for the stored one. */
export function displayBackground(stored: unknown, defaultBackground: string = "#ffffff"): unknown {
  return stored && stored !== defaultBackground ? stored : SKETCH_DISPLAY_TRANSPARENT
}

/**
 * Serializes the editor state on top of the file's own fields. Amby's fields (`elements`,
 * `appState`, `files`) take the current values; everything else, including `source`, stays as it
 * was in the file. A background the editor only displays as transparent is written back unchanged.
 */
export function serializeSketchWithTemplate(
  data: {
    elements?: readonly Record<string, unknown>[]
    appState?: Record<string, unknown>
    files?: Record<string, unknown>
  },
  template: SketchTemplate,
): string {
  let appState = data.appState
  const current = appState?.viewBackgroundColor
  if (template.backgroundShownAsTransparent) {
    if (current === SKETCH_DISPLAY_TRANSPARENT) {
      appState = { ...appState, viewBackgroundColor: template.storedBackground }
    } else if (current !== undefined) {
      // The person chose a colour: from now on the value is theirs, not the display stand-in.
      template.backgroundShownAsTransparent = false
    }
  }
  const elements = data.elements
  const json = serializeSketch({
    ...template.extras,
    ...data,
    appState,
    ...(template.obsidianEnvelope && elements ? { elements: elements.map(syncRawText) } : {}),
  })
  if (template.obsidianEnvelope) {
    const { prefix, suffix, encoding, eol } = template.obsidianEnvelope
    const encoded = encodeObsidianPayload(json, encoding, eol)
    return `${syncTextElementsSection(prefix, elements ?? [], eol)}${encoded}${suffix}`
  }
  return json
}

/** Keeps a loaded `rawText` equal to the current original text, so Obsidian does not restore old text. */
function syncRawText(el: Record<string, unknown>): Record<string, unknown> {
  if (el.type !== "text" || typeof el.rawText !== "string") return el
  const current = typeof el.originalText === "string" ? el.originalText : el.text
  return typeof current === "string" && current !== el.rawText ? { ...el, rawText: current } : el
}

const TEXT_ELEMENTS_HEADING_RE = /^#{1,2}[ \t]+Text Elements[ \t]*\r?$/m
/** Lines that end the section when they start a new entry: the `%%` before the drawing or a known heading. */
const TEXT_ELEMENTS_END_LINE_RE =
  /^(?:%%|#{1,2}[ \t]+(?:Embedded Files|Element Links|Text Elements|Excalidraw Data|Drawing))[ \t]*$/
const TEXT_ENTRY_END_RE = /^([\s\S]*?) \^([A-Za-z0-9_-]+)$/

interface TextElementsEntry {
  id: string
  text: string
  raw: string
}

/**
 * Finds where the entries end, scanning by entry so that a line inside an entry's text that looks
 * like a heading or `%%` does not end the section. Null when no terminator follows complete entries.
 */
function findTextElementsEnd(source: string, start: number): number | null {
  let offset = start
  let buffer: string[] = []
  for (const line of source.slice(start).match(/[^\n]*\n|[^\n]+$/g) ?? []) {
    const clean = line.replace(/\r?\n$/, "")
    if (buffer.length === 0) {
      if (TEXT_ELEMENTS_END_LINE_RE.test(clean)) return offset
      if (clean !== "") buffer.push(clean)
    } else {
      buffer.push(clean)
    }
    if (buffer.length > 0 && TEXT_ENTRY_END_RE.test(buffer.join("\n"))) buffer = []
    offset += line.length
  }
  return null
}

/** Parses the lines of a `## Text Elements` body; null when it is not plain `text ^id` entries. */
function parseTextElementsBody(body: string): TextElementsEntry[] | null {
  const entries: TextElementsEntry[] = []
  const lines = body.match(/[^\n]*\n|[^\n]+$/g) ?? []
  let buffer: string[] = []
  let raw = ""
  for (const line of lines) {
    const clean = line.replace(/\r?\n$/, "")
    if (buffer.length === 0 && clean === "") {
      // Blank separator lines belong to the previous entry
      if (entries.length > 0) entries[entries.length - 1].raw += line
      else raw += line
      continue
    }
    buffer.push(clean)
    raw += line
    const match = TEXT_ENTRY_END_RE.exec(buffer.join("\n"))
    if (match) {
      entries.push({ id: match[2], text: match[1], raw })
      buffer = []
      raw = ""
    }
  }
  if (buffer.length > 0) return null
  return entries
}

/**
 * Obsidian Excalidraw treats the `## Text Elements` list as the source of truth for text, so an
 * edit made here must reach it. Unchanged entries keep their bytes; if the section cannot be
 * parsed or located the source text is kept as is.
 */
function syncTextElementsSection(
  prefix: string,
  elements: readonly Record<string, unknown>[],
  eol: "\r\n" | "\n",
): string {
  const heading = TEXT_ELEMENTS_HEADING_RE.exec(prefix)
  if (!heading) return prefix
  const bodyStart =
    heading.index + heading[0].length + (prefix[heading.index + heading[0].length] === "\n" ? 1 : 0)
  const bodyEnd = findTextElementsEnd(prefix, bodyStart)
  if (bodyEnd === null) return prefix
  const body = prefix.slice(bodyStart, bodyEnd)
  const existing = parseTextElementsBody(body)
  if (!existing) return prefix

  const wanted: { id: string; text: string }[] = []
  for (const el of elements) {
    if (el.type !== "text" || el.isDeleted === true || typeof el.id !== "string") continue
    // originalText is the unwrapped text the person typed; `text` may have soft wraps as newlines.
    const source = typeof el.originalText === "string" ? el.originalText : el.text
    if (typeof source !== "string" || source === "") continue
    wanted.push({ id: el.id, text: source.replace(/\r\n/g, "\n") })
  }
  const unchanged =
    wanted.length === existing.length &&
    wanted.every(
      (w, i) => w.id === existing[i].id && w.text === existing[i].text.replace(/\r\n/g, "\n"),
    )
  if (unchanged) return prefix

  const byId = new Map(existing.map((e) => [e.id, e]))
  const next = wanted
    .map((w) => {
      const old = byId.get(w.id)
      if (old && old.text.replace(/\r\n/g, "\n") === w.text) return old.raw
      return `${w.text.replace(/\n/g, eol)} ^${w.id}${eol}${eol}`
    })
    .join("")
  return prefix.slice(0, bodyStart) + next + prefix.slice(bodyEnd)
}

/**
 * Returns canonical serialized JSON for a new default sketch.
 */
export function defaultSketchJson(): string {
  return serializeSketch(createDefaultSketch())
}
