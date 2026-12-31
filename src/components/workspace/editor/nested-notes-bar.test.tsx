// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import i18n from "@/lib/i18n"
import { DocumentBody, type DocumentBodyProps } from "./document-body"

vi.mock("../tiptap/TiptapEditor", () => ({
  TiptapEditor: () => <div className="ProseMirror" style={{ height: 2000 }} />,
}))
vi.mock("./document-title", () => ({ DocumentTitle: () => null }))
vi.mock("./document-area-controls", () => ({ DocumentAreaControls: () => null }))

function makeProps(overrides: Partial<DocumentBodyProps> = {}): DocumentBodyProps {
  return {
    docId: "note-1",
    docTitle: "Long",
    docPath: "/vault/Long.md",
    docModified: "",
    content: "# Long\n\nBody\n",
    onContentChange: vi.fn(),
    activeLayer: "editor",
    viewMode: "live",
    onViewModeChange: vi.fn(),
    contentWidth: "normal",
    onContentWidthChange: vi.fn(),
    isLocked: false,
    onToggleLock: vi.fn(),
    editingTitle: false,
    onEditingTitleChange: vi.fn(),
    nestedNotes: [],
    nestedNotesPlacement: "top",
    canvasEnabled: false,
    sketchEnabled: false,
    editorSelection: null,
    onEditorSelectionChange: vi.fn(),
    editorRef: {
      current: {
        focus: () => {},
        undo: () => {},
        redo: () => {},
        flush: () => {},
        appendMissingHeadings: () => "unchanged",
        getMarkdownSelection: () => null,
      },
    },
    scrollPositionKey: "note-1",
    scrollPosition: 0,
    ...overrides,
  }
}

const notes = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    id: `child-${index}`,
    name: `Child ${index}.md`,
    path: `/vault/Long/Child ${index}.md`,
    type: "file" as const,
  }))
const buttons = () => screen.queryAllByRole("button", { name: /^Child /, hidden: true })

beforeEach(async () => {
  await i18n.changeLanguage("en")
})

afterEach(cleanup)

describe("nested notes of a note", () => {
  it("draws no button while the database or another layer is shown", () => {
    const props = makeProps({ nestedNotes: notes(3), activeLayer: "database" })
    const view = render(<DocumentBody {...props} />)
    expect(buttons()).toHaveLength(0)
    view.rerender(<DocumentBody {...props} activeLayer="editor" />)
    expect(buttons()).toHaveLength(3)
    view.rerender(<DocumentBody {...props} activeLayer="database" />)
    expect(buttons()).toHaveLength(0)
  })

  it("draws a long list in parts and starts over for another note", () => {
    const props = makeProps({ nestedNotes: notes(250) })
    const view = render(<DocumentBody {...props} />)
    expect(buttons()).toHaveLength(100)
    fireEvent.click(screen.getByRole("button", { name: "Show more · 150 remaining" }))
    expect(buttons()).toHaveLength(200)
    fireEvent.click(screen.getByRole("button", { name: "Show more · 50 remaining" }))
    expect(buttons()).toHaveLength(250)
    expect(screen.queryByRole("button", { name: /^Show more/ })).toBeNull()
    view.rerender(<DocumentBody {...props} docId="note-2" />)
    expect(buttons()).toHaveLength(100)
  })

  it("opens the note of a button", () => {
    const onOpenItem = vi.fn()
    render(<DocumentBody {...makeProps({ nestedNotes: notes(2), onOpenItem })} />)
    fireEvent.click(buttons()[1])
    expect(onOpenItem).toHaveBeenCalledWith("child-1")
  })
})
