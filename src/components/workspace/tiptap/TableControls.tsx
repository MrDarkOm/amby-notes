"use client"

import { Button } from "@/components/ui/button"
import { IconButton } from "@/components/ui/icon-button"
import * as React from "react"
import { createPortal } from "react-dom"
import { useTranslation } from "react-i18next"
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  BetweenHorizontalEnd,
  BetweenHorizontalStart,
  BetweenVerticalEnd,
  BetweenVerticalStart,
  Plus,
  RemoveFormatting,
  Trash2,
} from "lucide-react"
import type { Editor } from "@tiptap/react"
import type { EditorState, Transaction } from "@tiptap/pm/state"

import { cn } from "@/lib/utils"

import {
  alignColumn,
  alignmentAtSelection,
  appendToTable,
  editTable,
  tableAtSelection,
  type ColumnAlignment,
  type TableEdit,
} from "./table-commands"

interface Box {
  tablePos: number
  left: number
  top: number
  right: number
  bottom: number
  /** How the column of the current cell is aligned; null when the selected columns differ. */
  align: ColumnAlignment | null
}

const ALIGNMENTS = [
  { to: "left", label: "tableControls.alignLeft", icon: AlignLeft },
  { to: "center", label: "tableControls.alignCenter", icon: AlignCenter },
  { to: "right", label: "tableControls.alignRight", icon: AlignRight },
  { to: "none", label: "tableControls.alignNone", icon: RemoveFormatting },
] as const

const TOOLBAR_HEIGHT = 30
const EDGE = 16

/** Where the table the cursor is in stands on screen, or null. */
function locate(editor: Editor): Box | null {
  if (editor.isDestroyed || !editor.isEditable || !editor.isFocused) return null
  const tablePos = tableAtSelection(editor.state)
  if (tablePos === null) return null
  const dom = editor.view.nodeDOM(tablePos)
  const table = dom instanceof HTMLElement ? (dom.querySelector("table") ?? dom) : null
  if (!table) return null
  const rect = table.getBoundingClientRect()
  if (rect.width === 0 || rect.bottom < 0 || rect.top > window.innerHeight) return null
  return {
    tablePos,
    left: rect.left,
    top: rect.top,
    right: rect.right,
    bottom: rect.bottom,
    align: alignmentAtSelection(editor.state),
  }
}

const same = (a: Box | null, b: Box | null) =>
  a === b ||
  (a !== null &&
    b !== null &&
    a.tablePos === b.tablePos &&
    a.left === b.left &&
    a.top === b.top &&
    a.right === b.right &&
    a.bottom === b.bottom &&
    a.align === b.align)

/**
 * Row and column controls of the table the cursor is in: a bar above it for the row and
 * column of the current cell, and a strip on its bottom and right edge that adds a row
 * or a column at the end.
 */
export function TableControls({ editor }: { editor: Editor }) {
  const { t } = useTranslation()
  const [box, setBox] = React.useState<Box | null>(null)

  React.useEffect(() => {
    let frame = 0
    const update = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const next = locate(editor)
        setBox((prev) => (same(prev, next) ? prev : next))
      })
    }
    update()
    editor.on("transaction", update)
    editor.on("focus", update)
    editor.on("blur", update)
    window.addEventListener("scroll", update, true)
    window.addEventListener("resize", update)
    return () => {
      cancelAnimationFrame(frame)
      editor.off("transaction", update)
      editor.off("focus", update)
      editor.off("blur", update)
      window.removeEventListener("scroll", update, true)
      window.removeEventListener("resize", update)
    }
  }, [editor])

  if (!box) return null

  const apply = (command: (state: EditorState, dispatch: (tr: Transaction) => void) => boolean) => {
    if (editor.isDestroyed) return
    command(editor.state, (tr) => editor.view.dispatch(tr.setMeta("uiEvent", "table")))
    editor.view.focus()
  }
  const edit = (kind: TableEdit) => () => apply(editTable(kind))
  const append = (what: "row" | "column") => () =>
    apply((state, dispatch) => appendToTable(state, box.tablePos, what, dispatch))

  const button = "min-h-6 gap-1 rounded text-2xs text-fg-muted hover:bg-surface-hover hover:text-fg"
  const strip =
    "fixed z-sticky flex items-center justify-center rounded border border-dashed border-line/80 bg-surface-raised/80 text-fg-muted hover:border-accent hover:text-fg"
  // The buttons take no focus: the cursor stays in its cell.
  const keepFocus = (event: React.MouseEvent) => event.preventDefault()
  const above = box.top - TOOLBAR_HEIGHT - 6

  return createPortal(
    <>
      <div
        role="toolbar"
        aria-label={t("tableControls.title")}
        data-table-controls="bar"
        className="fixed z-sticky flex items-center gap-0.5 rounded-lg border border-line bg-surface-overlay px-1 shadow-2"
        style={{
          left: Math.max(8, box.left),
          top: above >= 8 ? above : box.bottom + EDGE + 10,
          height: TOOLBAR_HEIGHT,
        }}
        onMouseDown={keepFocus}
      >
        <IconButton
          variant={null}
          size="icon-xs"
          type="button"
          className={button}
          label={t("tableControls.rowAbove")}
          onClick={edit("rowBefore")}
        >
          <BetweenHorizontalStart className="size-3.5" />
        </IconButton>
        <IconButton
          variant={null}
          size="icon-xs"
          type="button"
          className={button}
          label={t("tableControls.rowBelow")}
          onClick={edit("rowAfter")}
        >
          <BetweenHorizontalEnd className="size-3.5" />
        </IconButton>
        <IconButton
          variant={null}
          size="icon-xs"
          type="button"
          className={button}
          label={t("tableControls.columnLeft")}
          onClick={edit("columnBefore")}
        >
          <BetweenVerticalStart className="size-3.5" />
        </IconButton>
        <IconButton
          variant={null}
          size="icon-xs"
          type="button"
          className={button}
          label={t("tableControls.columnRight")}
          onClick={edit("columnAfter")}
        >
          <BetweenVerticalEnd className="size-3.5" />
        </IconButton>
        <span className="mx-0.5 h-4 w-px bg-line" />
        {ALIGNMENTS.map(({ to, label, icon: Icon }) => (
          <IconButton
            variant={null}
            size="icon-xs"
            key={to}
            type="button"
            data-table-align={to}
            aria-pressed={box.align === to}
            className={cn(button, box.align === to && "bg-surface-hover text-fg")}
            label={t(label)}
            onClick={() => apply(alignColumn(to))}
          >
            <Icon className="size-3.5" />
          </IconButton>
        ))}
        <span className="mx-0.5 h-4 w-px bg-line" />
        <Button
          variant={null}
          size={null}
          type="button"
          className={cn(
            button,
            "h-auto min-w-0 shrink text-left whitespace-normal px-1.5 font-normal",
          )}
          title={t("tableControls.deleteRow")}
          onClick={edit("deleteRow")}
        >
          <Trash2 className="size-3" />
          {t("tableControls.row")}
        </Button>
        <Button
          variant={null}
          size={null}
          type="button"
          className={cn(
            button,
            "h-auto min-w-0 shrink text-left whitespace-normal px-1.5 font-normal",
          )}
          title={t("tableControls.deleteColumn")}
          onClick={edit("deleteColumn")}
        >
          <Trash2 className="size-3" />
          {t("tableControls.column")}
        </Button>
        <Button
          variant={null}
          size={null}
          type="button"
          className={cn(
            button,
            "h-auto min-w-0 shrink text-left whitespace-normal px-1.5 font-normal",
          )}
          title={t("tableControls.deleteTable")}
          onClick={edit("deleteTable")}
        >
          <Trash2 className="size-3" />
          {t("tableControls.table")}
        </Button>
      </div>
      <button
        type="button"
        data-table-controls="add-row"
        className={
          /* This strip is the table's column-width hit target for appending a row. */ strip
        }
        style={{ left: box.left, top: box.bottom + 3, width: box.right - box.left, height: EDGE }}
        title={t("tableControls.addRow")}
        onMouseDown={keepFocus}
        onClick={append("row")}
      >
        <Plus className="size-3" />
      </button>
      <button
        type="button"
        data-table-controls="add-column"
        className={
          /* This strip is the table's row-height hit target for appending a column. */ strip
        }
        style={{ left: box.right + 3, top: box.top, width: EDGE, height: box.bottom - box.top }}
        title={t("tableControls.addColumn")}
        onMouseDown={keepFocus}
        onClick={append("column")}
      >
        <Plus className="size-3" />
      </button>
    </>,
    document.body,
  )
}
