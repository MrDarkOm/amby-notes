// @vitest-environment happy-dom
import * as React from "react"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { EditorView } from "@codemirror/view"
import type { Editor } from "@tiptap/core"
import i18n from "@/lib/i18n"
import { DocumentEditor } from "./document-editor"
import type { EditorFrameProps } from "./document-body"
import { NotePagesDossierContext } from "./note-pages-context"
import { flushEditorSerializations } from "../tiptap/editor-serialization-lifecycle"
import { markEditorUserIntent } from "../tiptap/editor-user-intent"
import { getMarkdownParser } from "../tiptap/markdown-parser"
import { missingHeadingNodes } from "../tiptap/missing-headings"
import { notePageAtPosition } from "../tiptap/note-pages"

const REQUIRED_SECTIONS = ["Основное", "Характеристика", "Биография", "Внешность", "Голос *и* речь"]
const ADD_SECTIONS_LABEL = "Add missing sections"

function TestMissingHeadingsFrame({
  locked,
  content,
  appendMissingHeadings,
  children,
}: EditorFrameProps) {
  const [blocked, setBlocked] = React.useState(false)
  const hasMissing = React.useMemo(
    () =>
      Boolean(
        !locked &&
        appendMissingHeadings &&
        missingHeadingNodes(getMarkdownParser().parse(content), REQUIRED_SECTIONS).length > 0,
      ),
    [locked, appendMissingHeadings, content],
  )
  return (
    <div>
      {hasMissing && appendMissingHeadings && (
        <button
          type="button"
          onClick={() => {
            const result = appendMissingHeadings(REQUIRED_SECTIONS)
            setBlocked(result === "blocked")
          }}
        >
          {ADD_SECTIONS_LABEL}
        </button>
      )}
      {blocked && <p role="alert">Could not add sections</p>}
      {children}
    </div>
  )
}

const olderNote = {
  id: "n1",
  title: "Алиса",
  content: "## Основное\n\n* * *\n\nНачало\n\n## Характеристика\n",
  path: "/vault/Алиса.md",
  modified: "0",
  wordCount: 1,
}

beforeEach(async () => {
  await i18n.changeLanguage("ru")
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe("DocumentEditor editorFrame appendMissingHeadings contract", () => {
  it.each(["live", "source"] as const)(
    "adds only missing sections to the latest %s buffer and undoes the addition in one step",
    async (viewMode) => {
      const onChange = vi.fn()
      const onDirty = vi.fn()
      const { container } = render(
        <NotePagesDossierContext.Provider value={true}>
          <DocumentEditor
            document={olderNote}
            editorFrame={TestMissingHeadingsFrame}
            viewMode={viewMode}
            onContentChange={onChange}
            onContentDirty={onDirty}
          />
        </NotePagesDossierContext.Provider>,
      )
      const add = await screen.findByRole("button", { name: ADD_SECTIONS_LABEL })
      if (viewMode === "source") {
        await waitFor(() => expect(container.querySelector(".cm-editor")).not.toBeNull())
      }
      expect(onChange).not.toHaveBeenCalled()

      const draft = "## Биография\n\nНесохранённая правка"
      act(() => {
        if (viewMode === "source") {
          const view = EditorView.findFromDOM(container.querySelector(".cm-editor")!)!
          view.dispatch({ changes: { from: view.state.doc.length, insert: "\n" + draft + "\n" } })
        } else {
          const editor = container.querySelector<HTMLElement & { editor: Editor }>(
            ".ProseMirror",
          )!.editor
          expect(notePageAtPosition(editor.state, 0)).toBe(0)
          markEditorUserIntent(editor)
          const { doc, schema } = editor.state
          const from = doc.content.size - doc.lastChild!.nodeSize
          editor.view.dispatch(
            editor.state.tr.insert(from, [
              schema.nodes.heading.create({ level: 2 }, schema.text("Биография")),
              schema.nodes.paragraph.create(null, schema.text("Несохранённая правка")),
            ]),
          )
        }
      })
      expect(onChange).not.toHaveBeenCalled()
      expect(onDirty).toHaveBeenCalledWith("n1")

      fireEvent.click(add)
      fireEvent.click(add)
      act(() => flushEditorSerializations())
      const fileBody = onChange.mock.lastCall?.[0] as string
      expect(onChange.mock.lastCall?.[1]).toBe("n1")
      expect(fileBody.match(/^## Биография$/gm)).toHaveLength(1)
      expect(fileBody).toContain("## Основное\n\n* * *\n\nНачало")
      expect(fileBody).toMatch(/## Внешность\n\n## Голос \\\*и\\\* речь/u)
      expect(fileBody).toContain(draft)

      fireEvent.click(screen.getByRole("button", { name: /^Отменить/u }))
      act(() => flushEditorSerializations())
      const afterUndo = onChange.mock.lastCall?.[0] as string
      expect(afterUndo).toContain(draft)
      expect(afterUndo).not.toContain("## Внешность")
      expect(afterUndo).not.toContain("## Голос")
    },
  )

  it("starts a document with second-level headings even when Source contains only spaces", async () => {
    const onChange = vi.fn()
    const { container } = render(
      <NotePagesDossierContext.Provider value={true}>
        <DocumentEditor
          document={{ ...olderNote, content: "    " }}
          editorFrame={TestMissingHeadingsFrame}
          viewMode="source"
          onContentChange={onChange}
        />
      </NotePagesDossierContext.Provider>,
    )
    await waitFor(() => expect(container.querySelector(".cm-editor")).not.toBeNull())
    fireEvent.click(await screen.findByRole("button", { name: ADD_SECTIONS_LABEL }))
    act(() => flushEditorSerializations())
    expect(onChange.mock.lastCall?.[0]).toMatch(/^ {4}\n\n## Основное\n\n## Характеристика/u)
  })

  it("keeps Source text intact when an unclosed fence would swallow the new headings", async () => {
    const onChange = vi.fn()
    render(
      <NotePagesDossierContext.Provider value={true}>
        <DocumentEditor
          document={{ ...olderNote, content: "## Основное\n\n```md\n## Биография" }}
          editorFrame={TestMissingHeadingsFrame}
          viewMode="source"
          onContentChange={onChange}
        />
      </NotePagesDossierContext.Provider>,
    )
    fireEvent.click(await screen.findByRole("button", { name: ADD_SECTIONS_LABEL }))
    act(() => flushEditorSerializations())
    expect(onChange).not.toHaveBeenCalled()
    expect(screen.getByRole("alert").textContent).toContain("Could not add sections")
  })

  it.each(["locked", "read"] as const)(
    "omits appendMissingHeadings on a %s document",
    async (mode) => {
      render(
        <NotePagesDossierContext.Provider value={true}>
          <DocumentEditor
            document={olderNote}
            editorFrame={TestMissingHeadingsFrame}
            viewMode={mode === "read" ? "read" : "live"}
            isLocked={mode === "locked"}
          />
        </NotePagesDossierContext.Provider>,
      )
      await act(async () => undefined)
      expect(screen.queryByRole("button", { name: ADD_SECTIONS_LABEL })).toBeNull()
    },
  )
})
