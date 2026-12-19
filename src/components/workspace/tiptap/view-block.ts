import type { Node as PMNode } from "@tiptap/pm/model"

/** The top-level block a caret was in, identified by its place and the start of its text. */
export interface ViewBlock {
  index: number
  head: string
}

const HEAD_LENGTH = 24

export function blockAt(doc: PMNode, position: number): ViewBlock {
  let offset = 0
  for (let index = 0; index < doc.childCount; index++) {
    const child = doc.child(index)
    if (position <= offset + child.nodeSize) {
      return { index, head: child.textContent.slice(0, HEAD_LENGTH) }
    }
    offset += child.nodeSize
  }
  return { index: Math.max(0, doc.childCount - 1), head: "" }
}

/**
 * Where that block starts in a note that has changed since. The block must still begin with the
 * same text at the same place, or be the only block that does; otherwise there is no safe place.
 */
export function blockStartPosition(doc: PMNode, block: ViewBlock): number | null {
  if (!block.head) return null
  const starts: number[] = []
  let offset = 0
  let sameSlot: number | null = null
  for (let index = 0; index < doc.childCount; index++) {
    const child = doc.child(index)
    if (child.isTextblock && child.textContent.startsWith(block.head)) {
      starts.push(offset + 1)
      if (index === block.index) sameSlot = offset + 1
    }
    offset += child.nodeSize
  }
  if (sameSlot !== null) return sameSlot
  return starts.length === 1 ? starts[0]! : null
}
