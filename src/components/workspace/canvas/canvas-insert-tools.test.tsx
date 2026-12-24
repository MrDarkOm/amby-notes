// @vitest-environment happy-dom
// The template and Mermaid buttons of the canvas toolbar, and the dialog behind the second one.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import * as React from "react"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import i18n from "@/lib/i18n"
import { CanvasMermaidDialog } from "./canvas-mermaid-dialog"
import { CanvasObjectsToolbar } from "./canvas-toolbar"

beforeEach(async () => {
  await i18n.changeLanguage("en")
})
afterEach(cleanup)

const noop = () => {}

describe("canvas toolbar", () => {
  const mount = () => {
    const onOpenTemplates = vi.fn()
    const onOpenMermaid = vi.fn()
    render(
      <CanvasObjectsToolbar
        mode="select"
        onModeChange={noop}
        onAddText={noop}
        onAddNote={noop}
        onAddBrush={noop}
        onAddImage={noop}
        onAddGroup={noop}
        onOpenTemplates={onOpenTemplates}
        onOpenMermaid={onOpenMermaid}
      />,
    )
    return { onOpenTemplates, onOpenMermaid }
  }

  it.each([
    ["Process", "process"],
    ["Topic map", "topic"],
    ["Project overview", "project"],
  ])("inserts the template %s from the menu", async (name, kind) => {
    const { onOpenTemplates } = mount()
    fireEvent.keyDown(screen.getByRole("button", { name: "Templates" }), { key: "Enter" })
    fireEvent.click(await screen.findByRole("menuitem", { name }))
    expect(onOpenTemplates).toHaveBeenCalledExactlyOnceWith(kind)
  })

  it("opens the Mermaid dialog", () => {
    const { onOpenMermaid } = mount()
    fireEvent.click(screen.getByRole("button", { name: "Insert Mermaid" }))
    expect(onOpenMermaid).toHaveBeenCalledOnce()
  })
})

describe("canvas Mermaid dialog", () => {
  const mount = () => {
    const onInsert = vi.fn()
    const onOpenChange = vi.fn()
    render(
      <CanvasMermaidDialog
        open
        onOpenChange={onOpenChange}
        onInsert={onInsert}
        getCenter={() => ({ x: 0, y: 0 })}
        focusCanvas={noop}
      />,
    )
    return { onInsert, onOpenChange, code: screen.getByRole<HTMLTextAreaElement>("textbox") }
  }
  const insert = () => screen.getByRole<HTMLButtonElement>("button", { name: "Add to Canvas" })

  it("starts from an example in the language of the interface", () => {
    expect(mount().code.value).toBe(i18n.t("canvas.mermaidCodePlaceholder"))
    expect(insert().disabled).toBe(false)
  })

  it("names the line it cannot read and does not insert", () => {
    const { code, onInsert } = mount()
    fireEvent.change(code, { target: { value: "flowchart TD\n  A --> B\n  A --> [" } })
    expect(screen.getByRole("status").textContent).toContain("Line 3")
    expect(insert().disabled).toBe(true)
    fireEvent.click(insert())
    expect(onInsert).not.toHaveBeenCalled()
  })

  it("says that only flowcharts are supported", () => {
    const { code } = mount()
    fireEvent.change(code, { target: { value: "sequenceDiagram\n  Alice->>Bob: Hi" } })
    expect(screen.getByRole("status").textContent).toBe(i18n.t("canvas.mermaidNotFlowchart"))
    expect(insert().disabled).toBe(true)
  })

  it("inserts nothing on Cancel", () => {
    const { onInsert, onOpenChange } = mount()
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(onInsert).not.toHaveBeenCalled()
  })

  // Cmd+Z of the canvas works only while the focus is inside it.
  it("gives the focus to the canvas after an insertion, and to the button after Cancel", async () => {
    function Board() {
      const [open, setOpen] = React.useState(false)
      const board = React.useRef<HTMLDivElement>(null)
      return (
        <div ref={board} tabIndex={0} data-testid="board">
          <button onClick={() => setOpen(true)}>open</button>
          <CanvasMermaidDialog
            open={open}
            onOpenChange={setOpen}
            onInsert={noop}
            getCenter={() => ({ x: 0, y: 0 })}
            focusCanvas={() => board.current?.focus()}
          />
        </div>
      )
    }
    const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 120)))
    render(<Board />)
    const opener = screen.getByText("open")
    opener.focus()
    fireEvent.click(opener)
    fireEvent.click(insert())
    await settle()
    expect(document.activeElement).toBe(screen.getByTestId("board"))

    opener.focus()
    fireEvent.click(opener)
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" })
    await settle()
    expect(document.activeElement).toBe(opener)
  })
})
