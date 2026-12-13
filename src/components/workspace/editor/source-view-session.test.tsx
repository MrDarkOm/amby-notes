// @vitest-environment happy-dom
import { act, cleanup, render } from "@testing-library/react"
import { EditorView } from "@codemirror/view"
import { undo } from "@codemirror/commands"
import { afterEach, expect, it, vi } from "vitest"
import { SourceEditor } from "../source-editor"
import type { EditorViewSession } from "./editor-view-session"

afterEach(cleanup)

it.each([true, false])(
  "restores selection and keeps undo only for unchanged Source text (%s)",
  (unchanged) => {
    const viewSession: EditorViewSession = {}
    const onChange = vi.fn()
    const mount = (value: string) => {
      const component = render(
        <SourceEditor value={value} onChange={onChange} viewSession={viewSession} />,
      )
      const view = EditorView.findFromDOM(component.container.querySelector(".cm-editor")!)!
      return { ...component, view }
    }
    const first = mount("original")
    act(() =>
      first.view.dispatch({
        changes: { from: 8, insert: " edited" },
        selection: { anchor: 12, head: 4 },
      }),
    )
    const participant = viewSession.mounted!
    act(() => expect(participant.flush()).toBe(true))
    expect(onChange).toHaveBeenCalledWith("original edited")
    viewSession.saved = participant.capture()
    first.unmount()
    expect(viewSession.mounted).toBeUndefined()
    expect(first.view.dom.isConnected).toBe(false)

    const second = mount(unchanged ? "original edited" : "new")
    expect(second.view).not.toBe(first.view)
    const { anchor, head } = second.view.state.selection.main
    expect([anchor, head]).toEqual(unchanged ? [12, 4] : [3, 3])
    act(() => expect(undo(second.view)).toBe(unchanged))
    expect(second.view.state.doc.toString()).toBe(unchanged ? "original" : "new")
  },
)
