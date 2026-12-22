import { Extension } from "@tiptap/core"
import { Plugin, PluginKey } from "@tiptap/pm/state"

// Word for the web does not copy headings and nested lists as such: a heading is a
// paragraph with `role="heading"`, and every list item is a list of its own that names its
// level. Both are put back before the HTML is read. Nothing but Word's markup is touched.

const HEADINGS = 'p.Paragraph[role="heading"][aria-level]'
const LISTS = "div.ListContainerWrapper"

function restoreHeading(paragraph: Element): void {
  const level = Math.min(Math.max(Number(paragraph.getAttribute("aria-level")) || 1, 1), 6)
  const heading = paragraph.ownerDocument.createElement(`h${level}`)
  // The filler Word ends a paragraph with would end the heading's name with a space.
  for (const filler of paragraph.querySelectorAll("span.EOP")) {
    if (!filler.textContent?.trim()) filler.remove()
  }
  // Bold here is how Word draws the heading style, not something typed in it.
  for (const run of paragraph.querySelectorAll<HTMLElement>("[style]")) {
    run.style.removeProperty("font-weight")
  }
  heading.append(...paragraph.childNodes)
  paragraph.replaceWith(heading)
}

/** A wrapper that holds only list items: anything else in it would be lost in joining. */
function isListWrapper(element: Element): boolean {
  return (
    element.matches(LISTS) &&
    element.children.length > 0 &&
    Array.from(element.children).every(
      (list) =>
        list.matches("ul, ol") && Array.from(list.children).every((item) => item.matches("li")),
    )
  )
}

/** The list wrappers that follow `first` with nothing between them. */
function neighbours(first: Element): Element[] {
  const run = [first]
  let next = first.nextSibling
  while (next) {
    if (next.nodeType === 1) {
      if (!isListWrapper(next as Element)) break
      run.push(next as Element)
    } else if (next.nodeType === 3 && next.textContent?.trim()) {
      break
    }
    next = next.nextSibling
  }
  return run
}

interface OpenList {
  level: number
  id: string | null
  element: HTMLElement
}

/** One nested list out of the one-item lists of a run of wrappers. */
function joinLists(run: Element[]): void {
  const items = run.flatMap((wrapper) =>
    Array.from(wrapper.querySelectorAll(":scope > ul > li, :scope > ol > li")),
  )
  if (items.length === 0) return
  const document = run[0].ownerDocument
  const joined = document.createDocumentFragment()
  const open: OpenList[] = []
  for (const item of items) {
    const own = item.parentElement as HTMLElement
    const tag = own.tagName.toLowerCase()
    const level = Number(item.getAttribute("data-aria-level")) || 1
    const id = item.getAttribute("data-listid")
    // Leave the deeper lists, down to the one this level goes into.
    while (open.length > 1 && open[open.length - 2].level >= level) open.pop()
    let top: OpenList | undefined = open[open.length - 1]
    // A level that was skipped on the way down is the same list on the way back.
    if (top && top.level > level) top.level = level
    // Another kind of list, or another list of Word's, at the same level starts anew.
    if (top && top.level === level) {
      if (top.element.tagName.toLowerCase() !== tag || top.id !== id) {
        open.pop()
        top = undefined
      }
    }
    if (!top || top.level < level) {
      const element = document.createElement(tag)
      const start = item.getAttribute("data-aria-posinset") ?? own.getAttribute("start")
      if (tag === "ol" && start && start !== "1") element.setAttribute("start", start)
      const parent = open[open.length - 1]?.element.lastElementChild
      ;(parent ?? joined).append(element)
      top = { level, id, element }
      open.push(top)
    }
    top.element.append(item)
  }
  run[0].before(joined)
  for (const wrapper of run) wrapper.remove()
}

/** The HTML with Word's headings and lists as ordinary ones; other HTML as it came. */
export function restoreWordStructure(html: string): string {
  if (!html.includes("ListContainerWrapper") && !/role=["']?heading/iu.test(html)) return html
  // A parsed document runs nothing and loads nothing.
  const { body } = new DOMParser().parseFromString(html, "text/html")
  const headings = body.querySelectorAll(HEADINGS)
  const lists = body.querySelectorAll(LISTS)
  if (headings.length === 0 && lists.length === 0) return html
  headings.forEach(restoreHeading)
  for (const wrapper of lists) {
    // Already taken into the run of an earlier one.
    if (wrapper.isConnected && isListWrapper(wrapper)) joinLists(neighbours(wrapper))
  }
  return body.innerHTML
}

export const WordPaste = Extension.create({
  name: "ambyWordPaste",

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey("ambyWordPaste"),
        props: { transformPastedHTML: (html) => restoreWordStructure(html) },
      }),
    ]
  },
})
