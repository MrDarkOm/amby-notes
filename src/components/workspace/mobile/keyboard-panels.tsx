import * as React from "react"
import { useTranslation } from "react-i18next"
import type { Editor } from "@tiptap/react"
import {
  ArrowDownToLine,
  ArrowLeftToLine,
  ArrowRightToLine,
  ArrowUpToLine,
  Bold,
  Braces,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ChevronsUpDown,
  Code,
  CornerDownLeft,
  Delete,
  ExternalLink,
  File,
  FileText,
  Highlighter,
  Italic,
  Link2,
  List,
  ListChecks,
  ListIndentDecrease,
  ListIndentIncrease,
  ListOrdered,
  Pencil,
  Quote,
  ScanText,
  Sigma,
  SquareRadical,
  Strikethrough,
  Superscript,
  Table,
  Trash2,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { EDITOR_BACKGROUND_COLORS } from "@/themes/palettes"
import { markEditorUserIntent } from "../tiptap/editor-user-intent"
import { indentSelection } from "../tiptap/indent-shortcut"
import {
  backspace,
  deleteBlock,
  enter,
  insertItem,
  moveCaret,
  moveLine,
  outdent,
  selectBlock,
} from "./keyboard-commands"

/** The yellow of the editor's background colours. */
const MARKER_COLOR = EDITOR_BACKGROUND_COLORS[2]

interface KeyProps {
  id: string
  label: string
  onRun: (event: React.MouseEvent<HTMLButtonElement>) => void
  active?: boolean
  disabled?: boolean
  className?: string
  children: React.ReactNode
}

/** A panel key. It never takes the focus, so the caret and the selection stay in the text. */
function Key({ id, label, onRun, active, disabled, className = "", children }: KeyProps) {
  const keep = (event: React.SyntheticEvent) => event.preventDefault()
  return (
    <Button
      type="button"
      variant="custom"
      className={`amby-mobile-key ${className}`}
      data-keyboard-key={id}
      aria-label={label}
      aria-pressed={active}
      disabled={disabled}
      onMouseDown={keep}
      onClick={onRun}
    >
      {children}
    </Button>
  )
}

function ListKeys({ editor }: { editor: Editor }) {
  const { t } = useTranslation()
  const toggle = (run: () => void) => () => {
    markEditorUserIntent(editor)
    run()
  }
  return (
    <div className="amby-mobile-key-group">
      <Key
        id="bullet-list"
        label={t("mobile.keyboard.bulletList")}
        active={editor.isActive("bulletList")}
        onRun={toggle(() => editor.chain().focus().toggleBulletList().run())}
      >
        <List />
      </Key>
      <Key
        id="ordered-list"
        label={t("mobile.keyboard.orderedList")}
        active={editor.isActive("orderedList")}
        onRun={toggle(() => editor.chain().focus().toggleOrderedList().run())}
      >
        <ListOrdered />
      </Key>
      <Key
        id="task-list"
        label={t("mobile.keyboard.taskList")}
        active={editor.isActive("taskList")}
        onRun={toggle(() => editor.chain().focus().toggleTaskList().run())}
      >
        <ListChecks />
      </Key>
    </div>
  )
}

const HEADING_LEVELS = [1, 2, 3, 4, 5] as const

export function FormatPanel({ editor }: { editor: Editor }) {
  const { t } = useTranslation()
  const run = (command: () => void) => () => {
    markEditorUserIntent(editor)
    command()
  }
  return (
    <>
      <div className="amby-mobile-key-row">
        {HEADING_LEVELS.map((level) => (
          <Key
            key={level}
            id={`h${level}`}
            className={`amby-mobile-key-heading amby-mobile-key-h${level}`}
            label={t("mobile.keyboard.headingLevel", { level })}
            active={editor.isActive("heading", { level })}
            onRun={run(() => editor.chain().focus().setHeading({ level }).run())}
          >
            H{level}
          </Key>
        ))}
        <Key
          id="paragraph"
          className="amby-mobile-key-text"
          label={t("mobile.keyboard.paragraph")}
          active={editor.isActive("paragraph")}
          onRun={run(() => editor.chain().focus().setParagraph().run())}
        >
          {t("mobile.keyboard.paragraphShort")}
        </Key>
      </div>
      <div className="amby-mobile-key-row">
        <div className="amby-mobile-key-group">
          <Key
            id="bold"
            label={t("mobile.keyboard.bold")}
            active={editor.isActive("bold")}
            onRun={run(() => editor.chain().focus().toggleBold().run())}
          >
            <Bold />
          </Key>
          <Key
            id="italic"
            label={t("mobile.keyboard.italic")}
            active={editor.isActive("italic")}
            onRun={run(() => editor.chain().focus().toggleItalic().run())}
          >
            <Italic />
          </Key>
          <Key
            id="strike"
            label={t("mobile.keyboard.strike")}
            active={editor.isActive("strike")}
            onRun={run(() => editor.chain().focus().toggleStrike().run())}
          >
            <Strikethrough />
          </Key>
          <Key
            id="inline-code"
            label={t("mobile.keyboard.code")}
            active={editor.isActive("code")}
            onRun={run(() => editor.chain().focus().toggleCode().run())}
          >
            <Code />
          </Key>
        </div>
        <div className="amby-mobile-key-group">
          <Key
            id="highlight"
            label={t("mobile.keyboard.highlight")}
            active={editor.isActive("highlight")}
            onRun={run(() => editor.chain().focus().toggleMark("highlight").run())}
          >
            <Highlighter />
          </Key>
          <Key
            id="highlight-color"
            label={t("mobile.keyboard.highlightColor")}
            active={editor.isActive("ambyTextStyle", { backgroundColor: MARKER_COLOR })}
            onRun={run(() => {
              const on = editor.isActive("ambyTextStyle", { backgroundColor: MARKER_COLOR })
              editor
                .chain()
                .focus()
                .setAmbyTextStyle({ backgroundColor: on ? null : MARKER_COLOR })
                .run()
            })}
          >
            <span className="amby-mobile-key-swatch" aria-hidden="true" />
          </Key>
        </div>
      </div>
      <div className="amby-mobile-key-row">
        <ListKeys editor={editor} />
        <div className="amby-mobile-key-group">
          <Key id="outdent" label={t("mobile.keyboard.outdent")} onRun={() => outdent(editor)}>
            <ListIndentDecrease />
          </Key>
          <Key
            id="indent"
            label={t("mobile.keyboard.indent")}
            onRun={run(() => indentSelection(editor))}
          >
            <ListIndentIncrease />
          </Key>
        </div>
        <Key
          id="backspace"
          className="amby-mobile-key-action"
          label={t("mobile.keyboard.backspace")}
          onRun={() => backspace(editor)}
        >
          <Delete />
        </Key>
      </div>
      <div className="amby-mobile-key-row">
        <div className="amby-mobile-key-group">
          <Key
            id="note-link"
            label={t("mobile.keyboard.link")}
            onRun={run(() => editor.chain().focus().insertContent("[[").run())}
          >
            <Link2 />
          </Key>
          <Key
            id="external-link"
            label={t("mobile.keyboard.externalLink")}
            onRun={() => insertItem(editor, "bookmark")}
          >
            <ExternalLink />
          </Key>
        </div>
        <div className="amby-mobile-key-group">
          <Key
            id="inline-math"
            label={t("mobile.keyboard.formula")}
            onRun={() => insertItem(editor, "math")}
          >
            <Sigma />
          </Key>
          <Key
            id="footnote"
            label={t("mobile.keyboard.footnote")}
            onRun={() => insertItem(editor, "footnote")}
          >
            <Superscript />
          </Key>
        </div>
        <Key
          id="enter"
          className="amby-mobile-key-action amby-mobile-key-enter"
          label={t("mobile.keyboard.enter")}
          onRun={() => enter(editor)}
        >
          <CornerDownLeft />
        </Key>
      </div>
    </>
  )
}

export function GamepadPanel({ editor }: { editor: Editor }) {
  const { t } = useTranslation()
  const run = (command: () => void) => () => {
    markEditorUserIntent(editor)
    command()
  }
  return (
    <div className="amby-mobile-pad">
      <div className="amby-mobile-pad-lists">
        <ListKeys editor={editor} />
      </div>
      <div className="amby-mobile-pad-jumps">
        <Key
          id="doc-start"
          className="amby-mobile-jump-up"
          label={t("mobile.keyboard.docStart")}
          onRun={() => moveCaret(editor, "doc-start")}
        >
          <ArrowUpToLine />
        </Key>
        <Key
          id="line-start"
          className="amby-mobile-jump-left"
          label={t("mobile.keyboard.lineStart")}
          onRun={() => moveCaret(editor, "line-start")}
        >
          <ArrowLeftToLine />
        </Key>
        <Key
          id="line-end"
          className="amby-mobile-jump-right"
          label={t("mobile.keyboard.lineEnd")}
          onRun={() => moveCaret(editor, "line-end")}
        >
          <ArrowRightToLine />
        </Key>
        <Key
          id="doc-end"
          className="amby-mobile-jump-down"
          label={t("mobile.keyboard.docEnd")}
          onRun={() => moveCaret(editor, "doc-end")}
        >
          <ArrowDownToLine />
        </Key>
      </div>
      <div className="amby-mobile-key-group amby-mobile-pad-middle">
        <Key
          id="code-block"
          label={t("mobile.keyboard.codeBlock")}
          onRun={() => insertItem(editor, "code")}
        >
          <Braces />
        </Key>
        <Key
          id="move-block"
          label={t("mobile.keyboard.moveBlock")}
          // The icon has two arrows: its upper half moves the block up, the lower half down.
          onRun={(event) => {
            const box = event.currentTarget.getBoundingClientRect()
            moveLine(editor, event.clientY > box.top + box.height / 2 ? "down" : "up")
          }}
        >
          <ChevronsUpDown />
        </Key>
      </div>
      <div className="amby-mobile-pad-arrows">
        {/* The cross behind the arrows: two pills and a rounded square. */}
        <span className="amby-mobile-pad-cross" data-part="tall" aria-hidden="true" />
        <span className="amby-mobile-pad-cross" data-part="wide" aria-hidden="true" />
        <span className="amby-mobile-pad-cross" data-part="middle" aria-hidden="true" />
        <Key
          id="up"
          className="amby-mobile-arrow-up"
          label={t("mobile.keyboard.up")}
          onRun={() => moveCaret(editor, "up")}
        >
          <ChevronUp />
        </Key>
        <Key
          id="left"
          className="amby-mobile-arrow-left"
          label={t("mobile.keyboard.left")}
          onRun={() => moveCaret(editor, "left")}
        >
          <ChevronLeft />
        </Key>
        <Key
          id="right"
          className="amby-mobile-arrow-right"
          label={t("mobile.keyboard.right")}
          onRun={() => moveCaret(editor, "right")}
        >
          <ChevronRight />
        </Key>
        <Key
          id="down"
          className="amby-mobile-arrow-down"
          label={t("mobile.keyboard.down")}
          onRun={() => moveCaret(editor, "down")}
        >
          <ChevronDown />
        </Key>
      </div>
      <div className="amby-mobile-key-group amby-mobile-pad-blocks">
        <Key
          id="quote"
          label={t("mobile.keyboard.quote")}
          onRun={() => insertItem(editor, "blockquote")}
        >
          <Quote />
        </Key>
        <Key
          id="callout"
          label={t("mobile.keyboard.callout")}
          onRun={() => insertItem(editor, "callout")}
        >
          <FileText />
        </Key>
        {/* Sketches are drawn on the computer only. */}
        <Key id="sketch" label={t("mobile.keyboard.sketch")} disabled onRun={() => {}}>
          <Pencil />
        </Key>
      </div>
      <Key
        id="backspace"
        className="amby-mobile-key-action amby-mobile-pad-backspace"
        label={t("mobile.keyboard.backspace")}
        onRun={() => backspace(editor)}
      >
        <Delete />
      </Key>
      <div className="amby-mobile-key-group amby-mobile-pad-block-tools">
        <Key
          id="delete-block"
          label={t("mobile.keyboard.deleteBlock")}
          onRun={() => deleteBlock(editor)}
        >
          <Trash2 />
        </Key>
        <Key
          id="select-block"
          label={t("mobile.keyboard.selectBlock")}
          onRun={run(() => selectBlock(editor))}
        >
          <ScanText />
        </Key>
      </div>
      <div className="amby-mobile-key-group amby-mobile-pad-inserts">
        <Key
          id="math-block"
          label={t("mobile.keyboard.formula")}
          onRun={() => insertItem(editor, "math")}
        >
          <SquareRadical />
        </Key>
        <Key
          id="embed"
          label={t("mobile.keyboard.embedFile")}
          onRun={() => insertItem(editor, "file-local")}
        >
          <File />
        </Key>
        <Key
          id="table"
          label={t("mobile.keyboard.table")}
          onRun={run(() =>
            editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(),
          )}
        >
          <Table />
        </Key>
      </div>
      <Key
        id="enter"
        className="amby-mobile-key-action amby-mobile-key-enter amby-mobile-pad-enter"
        label={t("mobile.keyboard.enter")}
        onRun={() => enter(editor)}
      >
        <CornerDownLeft />
      </Key>
    </div>
  )
}
