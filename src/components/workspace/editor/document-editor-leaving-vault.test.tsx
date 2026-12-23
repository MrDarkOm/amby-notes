// @vitest-environment happy-dom
// While another vault is read, nothing of the old one can be saved any more, so nothing of it can be
// edited: neither the text nor a drawing.
import { act, cleanup, render } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { useVaultStore } from "../use-vault-store"
import { DocumentEditor, type Document } from "./document-editor"

const editable = vi.hoisted(
  () => ({ editor: [], canvas: [], sketch: [] }) as Record<string, boolean[]>,
)
vi.mock("./document-header", () => ({ DocumentHeader: () => null }))
vi.mock("../tiptap/TiptapEditor", () => ({
  TiptapEditor: (props: { editable: boolean }) => {
    editable.editor.push(props.editable)
    return <i data-testid="editor" />
  },
}))
vi.mock("../canvas-editor", () => ({
  CanvasEditor: (props: { isLocked: boolean }) => {
    editable.canvas.push(!props.isLocked)
    return <i data-testid="canvas" />
  },
}))
vi.mock("../sketch-editor", () => ({
  SketchEditor: (props: { isLocked: boolean }) => {
    editable.sketch.push(!props.isLocked)
    return <i data-testid="sketch" />
  },
}))

const last = (layer: string) => editable[layer][editable[layer].length - 1]

const document = {
  id: "/vault/a.md",
  title: "a",
  content: "x",
  path: "/vault/a.md",
  modified: "",
  wordCount: 1,
} as unknown as Document

beforeEach(() => useVaultStore.setState({ vault: "/vault", switching: false }))
afterEach(cleanup)

it.each(["editor", "canvas", "sketch"] as const)(
  "keeps the %s read only while another vault is being opened",
  async (layer) => {
    const view = render(
      <DocumentEditor
        vault="/vault"
        activeLayer={layer}
        canvasEnabled
        sketchEnabled
        document={document}
      />,
    )
    await view.findByTestId(layer)
    expect(last(layer)).toBe(true)
    act(() => useVaultStore.setState({ switching: true }))
    expect(last(layer)).toBe(false)
    act(() => useVaultStore.setState({ switching: false }))
    expect(last(layer)).toBe(true)
  },
)
