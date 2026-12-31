import { isolateHistory } from "@codemirror/commands"
import { MapMode } from "@codemirror/state"
import { EditorView, type ViewUpdate } from "@codemirror/view"
import type { EditorTarget } from "@/lib/modules/host/editor-targets"

const followers = new WeakMap<EditorView, Set<(update: ViewUpdate) => void>>()

/** Lets the places captured in this editor move with its text. */
export const sourceTargetTracking = EditorView.updateListener.of((update) => {
  if (update.docChanged) followers.get(update.view)?.forEach((follow) => follow(update))
})

/** The cursor of the Markdown editor (the end of a selection) as a place that follows the text. */
export function captureSourceTarget(view: EditorView, noteId: string): EditorTarget | null {
  if (view.state.readOnly) return null
  let pos: number | null = view.state.selection.main.to
  const own = followers.get(view) ?? new Set()
  followers.set(view, own)
  const follow = ({ changes, startState }: ViewUpdate) => {
    if (pos === null) return
    let replaced = false
    changes.iterChangedRanges((from, to) => {
      if (from === 0 && to === startState.doc.length && to > 0) replaced = true
    })
    // The whole text was read again from the disk: the old place means nothing in it.
    pos = replaced ? null : changes.mapPos(pos, 1, MapMode.TrackDel)
  }
  own.add(follow)

  return {
    noteId,
    release: () => {
      own.delete(follow)
    },
    insertText: (text) => {
      if (pos === null || !view.dom.isConnected) return "targetGone"
      if (view.state.readOnly) return "readOnly"
      const at = pos
      const { main } = view.state.selection
      const cursorIsHere = main.empty && main.head === at
      view.dispatch({
        changes: { from: at, insert: text },
        ...(cursorIsHere ? { selection: { anchor: at + text.length } } : {}),
        scrollIntoView: cursorIsHere && view.hasFocus,
        annotations: isolateHistory.of("full"),
      })
      return "inserted"
    },
  }
}
