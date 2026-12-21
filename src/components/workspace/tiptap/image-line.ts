import { Extension } from "@tiptap/core"
import { isEnterKey } from "@/lib/keyboard"
import { blockAnchorSuffix } from "./block-anchors"
import {
  Plugin,
  PluginKey,
  TextSelection,
  type EditorState,
  type Transaction,
} from "@tiptap/pm/state"
import type { Node as PMNode } from "@tiptap/pm/model"
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view"

/**
 * A line that holds only images (or attachments drawn from an image node). The
 * images are inline nodes, so the cursor can stand beside them; text typed or pasted
 * there goes to a new line instead: above when the cursor is before the first image,
 * below otherwise. A click beside the images places the cursor at the nearest useful
 * edge, while a click on an image selects it. Images that share a line with text are
 * left alone.
 */

function isImageLine(node: PMNode): boolean {
  if (node.type.name !== "paragraph" || node.childCount === 0) return false
  const anchor = blockAnchorSuffix(node)
  const content = anchor ? node.content.cut(0, anchor.offset) : node.content
  return content.childCount > 0 && content.content.every((child) => child.type.name === "image")
}

/** Whether a document position is inside a line that holds only images. */
export function isImageLinePos(state: EditorState, pos: number): boolean {
  return isImageLine(state.doc.resolve(pos).parent)
}

function imageContentSize(node: PMNode): number {
  return blockAnchorSuffix(node)?.offset ?? node.content.size
}

type ImageLineTarget = { element: HTMLElement; position: ReturnType<EditorState["doc"]["resolve"]> }

function imageLineTarget(view: EditorView, target: EventTarget | null): ImageLineTarget | null {
  if (!(target instanceof HTMLElement) || !view.dom.contains(target) || target === view.dom) {
    return null
  }
  const element = target.closest("p")
  if (
    !(element instanceof HTMLElement) ||
    element !== target ||
    target.closest(".amby-image-wrap")
  ) {
    return null
  }
  try {
    const position = view.state.doc.resolve(view.posAtDOM(element, 0))
    if (
      position.depth === 0 ||
      !isImageLine(position.parent) ||
      view.nodeDOM(position.before()) !== element
    ) {
      return null
    }
    return { element, position }
  } catch {
    return null
  }
}

/** Place a text cursor on the usable side of an image line after a click in its empty area. */
export function placeCaretBesideImages(
  view: EditorView,
  target: EventTarget | null,
  clientX = Number.POSITIVE_INFINITY,
): boolean {
  const imageTarget = imageLineTarget(view, target)
  if (!imageTarget) return false

  const { element, position } = imageTarget
  const firstImage = element.querySelector<HTMLElement>(".amby-image-wrap")
  const before = position.start()
  const after = before + imageContentSize(position.parent)
  const at = firstImage && clientX < firstImage.getBoundingClientRect().left ? before : after

  view.dispatch(
    view.state.tr.setSelection(TextSelection.create(view.state.doc, at)).scrollIntoView(),
  )
  view.focus()
  return true
}

/** Adds an empty line next to the image line the cursor is on and moves the cursor into it. */
export function moveOffImageLine(state: EditorState): Transaction | null {
  const { selection, schema } = state
  if (!selection.empty) return null
  const { $from } = selection
  if (!isImageLine($from.parent)) return null
  const before = $from.parentOffset === 0
  const pos = before ? $from.before() : $from.after()
  const tr = state.tr.insert(pos, schema.nodes.paragraph.create())
  return tr.setSelection(TextSelection.create(tr.doc, pos + 1))
}

/**
 * Every image line is marked, with an extra class when the selection is at its right
 * edge so CSS can draw a reachable caret without adding bytes to the document.
 * Blocks are walked without their inline content.
 */
export function imageLineDecorations(doc: PMNode): DecorationSet {
  const decorations: Decoration[] = []
  doc.descendants((node, pos) => {
    if (node.isTextblock) {
      if (isImageLine(node)) {
        decorations.push(
          Decoration.node(pos, pos + node.nodeSize, {
            class: "amby-image-line",
          }),
        )
      }
      return false
    }
    return node.isBlock
  })
  return DecorationSet.create(doc, decorations)
}

/** Selection-only caret decoration. It deliberately avoids walking the document. */
function imageLineCaretDecoration(selection: EditorState["selection"]): Decoration | null {
  if (!selection.empty || !isImageLine(selection.$from.parent)) return null
  if (selection.$from.parentOffset !== imageContentSize(selection.$from.parent)) return null

  const end = selection.$from.pos
  return Decoration.node(end - 1, end, {
    class: "amby-image-line--caret-after",
  })
}

/** Text typed beside an image that stands alone on its line, written on a new line. */
export function typeOffImageLine(state: EditorState, text: string): Transaction | null {
  const tr = moveOffImageLine(state)
  if (!tr) return null
  return tr.insertText(text).scrollIntoView()
}

const imageLineKey = new PluginKey<DecorationSet>("imageLine")

export const ImageLine = Extension.create({
  name: "imageLine",
  // Ahead of input rules, footnote typing and the paste handlers, which then work
  // on the new line.
  priority: 300,

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: imageLineKey,
        state: {
          init: (_config, state) => imageLineDecorations(state.doc),
          apply: (tr, previous) => (tr.docChanged ? imageLineDecorations(tr.doc) : previous),
        },
        props: {
          decorations: (state) => {
            const pluginState = imageLineKey.getState(state)
            if (!pluginState) return null
            const caret = imageLineCaretDecoration(state.selection)
            if (!caret) return pluginState
            return pluginState.add(state.doc, [caret])
          },
          handleDOMEvents: {
            mousedown(view, event) {
              if (
                event.button !== 0 ||
                !placeCaretBesideImages(view, event.target, event.clientX)
              ) {
                return false
              }
              event.preventDefault()
              return true
            },
          },
          handleKeyDown(view, event) {
            if (
              !isEnterKey(event) ||
              event.shiftKey ||
              event.metaKey ||
              event.ctrlKey ||
              event.altKey
            ) {
              return false
            }
            const tr = moveOffImageLine(view.state)
            if (!tr) return false
            view.dispatch(tr)
            return true
          },
          handleTextInput(view, from, to, text) {
            if (from !== to) return false
            const tr = typeOffImageLine(view.state, text)
            if (!tr) return false
            view.dispatch(tr)
            return true
          },
          handlePaste(view) {
            const tr = moveOffImageLine(view.state)
            if (tr) view.dispatch(tr)
            // The paste itself goes on through the other handlers, now on the new line.
            return false
          },
        },
      }),
    ]
  },
})
