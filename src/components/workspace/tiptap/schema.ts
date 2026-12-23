import { Link } from "@tiptap/extension-link"
import { getSchema, PasteRule, type Extensions } from "@tiptap/core"
import StarterKit from "@tiptap/starter-kit"
import { TableRow } from "@tiptap/extension-table"
import { TaskList } from "@tiptap/extension-task-list"
import { TaskItem } from "@tiptap/extension-task-item"
import { AmbyTextStyle } from "./marks/amby-text-style"
import { AmbyUnderline } from "./marks/amby-underline"
import { AmbyHighlight } from "./marks/amby-highlight"
import { AmbyHtml } from "./marks/amby-html"
import { MarkdownMarkup } from "./markdown-markup"
import { CalloutNode } from "./callout-node"
import { AmbyBlockNode } from "./amby-block-node"
import { AmbyImage } from "./amby-image"
import { TransclusionNode } from "./transclusion-node"
import { OpaqueHtmlBlock } from "./opaque-html-node"
import { MarkdownTable, MarkdownTableCell, MarkdownTableHeader } from "./markdown-table"
import { OpaqueMarkdownBlock } from "./opaque-markdown-node"
import { Column, ColumnSet } from "./columns-node"
import { AmbyCodeBlock } from "./code-block"
import { FootnoteDefinition, FootnoteInline, FootnoteReference } from "./footnote-nodes"

// A pasted link label can itself look like a URL. Tiptap's plain URL
// paste rule would otherwise replace the explicit destination with the label.
const AmbyLink = Link.extend({
  addPasteRules() {
    return (this.parent?.() ?? []).map(
      (rule) =>
        new PasteRule({
          find: rule.find,
          handler: (props) => {
            const { state, range } = props
            if (state.tr.doc.rangeHasMark(range.from, range.to, this.type)) return
            return rule.handler(props)
          },
        }),
    )
  },
})

// Schema-defining extensions — identical for Live and Read, and the source of
// truth for the standalone schema used by the markdown conversion layer.
// Kept in its own module so `markdown.ts` and `extensions.ts` can both depend
// on it without a circular import.
export const schemaExtensions: Extensions = [
  StarterKit.configure({
    // We ship a custom underline mark (custom on-disk serialization).
    underline: false,
    link: false,
    heading: { levels: [1, 2, 3, 4, 5, 6] },
    // The note's own code block: the same node, drawn with colours and a Copy button.
    codeBlock: false,
    // No blinking dash beside blocks without text (a database, an image, columns).
    gapcursor: false,
    // The note may end with such a block; `line-after-block.ts` brings back a line to
    // write on when the area below it is clicked.
    trailingNode: false,
  }),
  // Clicks must not navigate away inside the Tauri webview.
  AmbyLink.configure({ openOnClick: false, autolink: true }),
  AmbyCodeBlock,
  // A Markdown table has no place to store a column width, so a drag would be lost on save.
  MarkdownTable.configure({ resizable: false }),
  TableRow,
  MarkdownTableHeader,
  MarkdownTableCell,
  TaskList,
  TaskItem.configure({ nested: true }),
  AmbyImage.configure({ inline: true }),
  MarkdownMarkup,
  AmbyTextStyle,
  AmbyUnderline,
  AmbyHighlight,
  AmbyHtml,
  FootnoteReference,
  FootnoteInline,
  FootnoteDefinition,
  OpaqueHtmlBlock,
  OpaqueMarkdownBlock,
  ColumnSet,
  Column,
  CalloutNode,
  AmbyBlockNode,
  TransclusionNode,
]

export const editorSchema = getSchema(schemaExtensions)
