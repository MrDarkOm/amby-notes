// @vitest-environment happy-dom
// Focus goes back to the opener only when a dialog was dismissed (Esc, X, outside click, Cancel),
// never when it closed because its action succeeded: a tree row that is focused again would make
// Delete, Cmd+Backspace and F2 act on the item the person just left.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import * as React from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import i18n from "@/lib/i18n"
import { DeleteConfirmationDialog } from "@/components/workspace/delete-confirmation-dialog"
import { DatabaseRowDialog } from "@/components/workspace/database/database-dialogs"
import { Dialog, DialogClose, DialogContent, DialogTitle } from "./dialog"

afterEach(cleanup)

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 120))
  })

/** A tree row whose keys act on its note, like tree/use-tree-keyboard.ts. */
function Tree({ children, onKey }: { children: React.ReactNode; onKey: (key: string) => void }) {
  return (
    <div>
      <button data-tree-row onKeyDown={(event) => onKey(event.key)}>
        previous note
      </button>
      {children}
    </div>
  )
}

function SearchLike({ onKey }: { onKey: (key: string) => void }) {
  const [open, setOpen] = React.useState(false)
  return (
    <Tree onKey={onKey}>
      <button onClick={() => setOpen(true)}>open search</button>
      <Dialog open={open} onOpenChange={(value) => !value && setOpen(false)}>
        <DialogContent>
          <DialogTitle>Search</DialogTitle>
          {/* Choosing a result: the owner closes the dialog after its action. */}
          <button onClick={() => setOpen(false)}>choose note</button>
          <DialogClose>cancel</DialogClose>
        </DialogContent>
      </Dialog>
    </Tree>
  )
}

const row = () => document.querySelector<HTMLElement>("[data-tree-row]")!

async function openFromRow() {
  row().focus()
  fireEvent.click(screen.getByText("open search"))
  await screen.findByText("Search")
}

describe("focus after a dialog closes", () => {
  it("search: choosing a note leaves the focus off the tree row, and Delete does nothing to it", async () => {
    const keys = vi.fn()
    render(<SearchLike onKey={keys} />)
    await openFromRow()
    fireEvent.click(screen.getByText("choose note"))
    await settle()
    expect(document.activeElement).not.toBe(row())
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Delete" })
    expect(keys).not.toHaveBeenCalled()
  })

  it("dismissing (Escape, or a close button) returns the focus to the opener", async () => {
    render(<SearchLike onKey={() => {}} />)
    const opener = screen.getByText("open search")
    opener.focus()
    fireEvent.click(opener)
    fireEvent.keyDown(await screen.findByRole("dialog"), { key: "Escape" })
    await settle()
    expect(document.activeElement).toBe(opener)

    opener.focus()
    fireEvent.click(opener)
    await screen.findByText("Search")
    fireEvent.click(screen.getByText("cancel"))
    await settle()
    expect(document.activeElement).toBe(opener)
  })

  it("a dismissal the owner refuses (busy) does not make a later success a dismissal", async () => {
    function Busy() {
      const [open, setOpen] = React.useState(false)
      return (
        <div>
          <button onClick={() => setOpen(true)}>open busy</button>
          <Dialog open={open} onOpenChange={() => {}}>
            <DialogContent>
              <DialogTitle>Busy</DialogTitle>
              <button onClick={() => setOpen(false)}>finish</button>
            </DialogContent>
          </Dialog>
        </div>
      )
    }
    render(<Busy />)
    const opener = screen.getByText("open busy")
    opener.focus()
    fireEvent.click(opener)
    fireEvent.keyDown(await screen.findByRole("dialog"), { key: "Escape" })
    await settle()
    fireEvent.click(screen.getByText("finish"))
    await settle()
    expect(document.activeElement).not.toBe(opener)
  })

  it("the delete confirmation: confirming leaves the focus off the row; Escape returns it", async () => {
    await i18n.changeLanguage("en")
    const keys = vi.fn()
    function Ask() {
      const [asking, setAsking] = React.useState(false)
      return (
        <Tree onKey={keys}>
          <button onClick={() => setAsking(true)}>ask</button>
          {asking && (
            <DeleteConfirmationDialog
              name="Idea"
              onCancel={() => setAsking(false)}
              onConfirm={() => setAsking(false)}
            />
          )}
        </Tree>
      )
    }
    render(<Ask />)
    row().focus()
    fireEvent.click(screen.getByText("ask"))
    fireEvent.click(await screen.findByText(i18n.t("docEditor.delete")))
    await settle()
    expect(document.activeElement).not.toBe(row())
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Delete" })
    expect(keys).not.toHaveBeenCalled()

    // Escape is a dismissal: the row has the focus again, nothing was deleted.
    row().focus()
    fireEvent.click(screen.getByText("ask"))
    fireEvent.keyDown(await screen.findByRole("dialog"), { key: "Escape" })
    await settle()
    expect(document.activeElement).toBe(row())
  })

  it("the new-row dialog: Cancel returns the focus, creating does not", async () => {
    await i18n.changeLanguage("en")
    function Host() {
      const [open, setOpen] = React.useState(false)
      return (
        <div>
          <button onClick={() => setOpen(true)}>plus</button>
          <DatabaseRowDialog
            open={open}
            onOpenChange={setOpen}
            rowTitle="Card"
            onRowTitleChange={() => {}}
            mutationBusy={false}
            mutationError={null}
            onCreate={() => setOpen(false)}
          />
        </div>
      )
    }
    render(<Host />)
    const plus = screen.getByText("plus")
    plus.focus()
    fireEvent.click(plus)
    fireEvent.click(await screen.findByText("Cancel"))
    await settle()
    expect(document.activeElement).toBe(plus)

    plus.focus()
    fireEvent.click(plus)
    fireEvent.click(await screen.findByText("Create"))
    await settle()
    expect(document.activeElement).not.toBe(plus)
  })
})
