import {
  codeFolding,
  foldGutter,
  foldKeymap,
  foldNodeProp,
  foldService,
  foldedRanges,
  unfoldEffect,
} from "@codemirror/language"
import { markdown } from "@codemirror/lang-markdown"
import { EditorSelection, EditorState, Prec, type Line, type StateEffect } from "@codemirror/state"
import { EditorView, keymap } from "@codemirror/view"

// Folding in Source mode: heading sections (CodeMirror's Markdown knows them) and
// `<details>` blocks. It is editor state, never part of the text or of undo history.

function detailsBalance(line: string): number {
  return (
    (line.match(/<details(?=[\s/>]|$)/gi)?.length ?? 0) -
    (line.match(/<\/details\s*>/gi)?.length ?? 0)
  )
}

/** From the end of the `<details>` line, or of its summary, to the line that closes it. */
const detailsFolding = foldService.of((state, lineStart) => {
  const first = state.doc.lineAt(lineStart)
  if (!/^ {0,3}<details(?=[\s/>]|$)/i.test(first.text)) return null
  let depth = detailsBalance(first.text)
  if (depth <= 0) return null
  let from = first.to
  const rest = state.doc.iterLines(first.number + 1)
  let pos = first.to + 1
  for (let number = first.number + 1; !rest.next().done; number += 1) {
    const text = rest.value
    if (number === first.number + 1 && /<summary[\s>].*<\/summary>/i.test(text)) {
      from = pos + text.length
    }
    depth += detailsBalance(text)
    if (depth <= 0) return { from, to: pos + text.length }
    pos += text.length + 1
  }
  return null
})

/** Folds that a selection or a change reaches into must open. */
function touchedFolds(
  state: EditorState,
  from: number,
  to: number,
  touches: (a: number, b: number) => boolean,
): StateEffect<unknown>[] {
  const effects: StateEffect<unknown>[] = []
  foldedRanges(state).between(from, to, (a, b) => {
    if (touches(a, b)) effects.push(unfoldEffect.of({ from: a, to: b }))
  })
  return effects
}

// A change in or a caret inside what is folded must be seen: the fold opens with it.
const openTouched = EditorState.transactionExtender.of((tr) => {
  if (!foldedRanges(tr.startState).size) return null
  const effects: StateEffect<unknown>[] = []
  if (tr.docChanged) {
    tr.changes.iterChangedRanges((from, to) => {
      for (const effect of touchedFolds(tr.startState, from, to, (a, b) => to > a && from <= b)) {
        // What an extender adds is read against the new text.
        const range = effect.value as { from: number; to: number }
        effects.push(
          unfoldEffect.of({
            from: tr.changes.mapPos(range.from, 1),
            to: tr.changes.mapPos(range.to, -1),
          }),
        )
      }
    })
  }
  if (tr.selection && !tr.docChanged) {
    const { anchor, head, from, to } = tr.newSelection.main
    effects.push(
      ...touchedFolds(tr.state, from, to, (a, b) => [anchor, head].some((at) => at > a && at < b)),
    )
  }
  return effects.length ? { effects } : null
})

/** Backspace after a fold, or Delete before it, first shows what it would remove. */
function openInsteadOfDeleting(view: EditorView, direction: "back" | "forward"): boolean {
  const { main } = view.state.selection
  if (!main.empty) return false
  const effects = touchedFolds(view.state, main.head, main.head, (a, b) =>
    direction === "back" ? b === main.head : a === main.head,
  )
  if (effects.length) view.dispatch({ effects })
  return effects.length > 0
}

/** Puts the caret on a line and scrolls to it, opening whatever hides it. */
export function revealSourceLine(view: EditorView, number: number): void {
  const line: Line = view.state.doc.line(Math.min(number + 1, view.state.doc.lines))
  view.dispatch({
    selection: EditorSelection.cursor(line.to),
    effects: [
      ...touchedFolds(view.state, line.from, line.to, (a, b) => a < line.to && b >= line.to),
      EditorView.scrollIntoView(line.from, { y: "start" }),
    ],
  })
  if (window.matchMedia("(pointer: fine)").matches) view.contentDOM.focus({ preventScroll: true })
}

export function sourceFolding() {
  return [
    // Only sections and `<details>` fold: not every paragraph, list and fence.
    markdown({ extensions: { props: [foldNodeProp.add(() => () => null)] } }),
    detailsFolding,
    codeFolding(),
    foldGutter({ openText: "⌄", closedText: "›" }),
    openTouched,
    Prec.high(
      keymap.of([
        ...foldKeymap,
        { key: "Backspace", run: (view) => openInsteadOfDeleting(view, "back") },
        { key: "Mod-Backspace", run: (view) => openInsteadOfDeleting(view, "back") },
        { key: "Delete", run: (view) => openInsteadOfDeleting(view, "forward") },
        { key: "Mod-Delete", run: (view) => openInsteadOfDeleting(view, "forward") },
      ]),
    ),
  ]
}
