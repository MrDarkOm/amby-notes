// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import * as React from "react"
import { afterEach, describe, expect, it } from "vitest"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "./dropdown-menu"
import { setFocusSuccessor } from "@/lib/focus-successor"
import { Dialog, DialogContent, DialogTitle } from "./dialog"

afterEach(cleanup)

// Role queries are very slow under happy-dom; the dialog is found by its attribute.
// `waitFor` hangs on these Radix trees under happy-dom, so a plain poll inside act is used.
const until = async (condition: () => boolean) => {
  for (let attempt = 0; attempt < 100 && !condition(); attempt += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
  }
  expect(condition()).toBe(true)
}
const dialogEl = async () => {
  await until(() => document.querySelector("[role=dialog]") !== null)
  return document.querySelector("[role=dialog]") as HTMLElement
}
const dialogNow = () => document.querySelector("[role=dialog]")

function MenuOpensDialog() {
  const [open, setOpen] = React.useState(false)
  return (
    <div>
      <button>before</button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button>New</button>
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem onSelect={() => setOpen(true)}>Database</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogTitle>Create database</DialogTitle>
          <input aria-label="name" />
          <button onClick={() => setOpen(false)}>Cancel</button>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function PlainButtonOpensDialog() {
  const [open, setOpen] = React.useState(false)
  const [shown, setShown] = React.useState(true)
  return (
    <div>
      <div data-testid="lane">
        {shown && <button onClick={() => setOpen(true)}>Add card</button>}
        <button>Sibling</button>
      </div>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogTitle>New card</DialogTitle>
          <input aria-label="title" />
          <button onClick={() => setShown(false)}>Remove opener and close</button>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function ActionFocusesElsewhere() {
  const [open, setOpen] = React.useState(false)
  const editor = React.useRef<HTMLInputElement>(null)
  return (
    <div>
      <button onClick={() => setOpen(true)}>Create note</button>
      <input aria-label="editor" ref={editor} />
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogTitle>New note</DialogTitle>
          <button
            onClick={() => {
              // The action closes the dialog and moves the focus on right after, as creating a note
              // does when it opens the editor (the dialog's own trap would pull it back before).
              setOpen(false)
              setTimeout(() => editor.current?.focus(), 0)
            }}
          >
            Create
          </button>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function NestedDialogs() {
  const [first, setFirst] = React.useState(false)
  const [second, setSecond] = React.useState(false)
  return (
    <div>
      <button onClick={() => setFirst(true)}>Open first</button>
      <Dialog open={first} onOpenChange={setFirst}>
        <DialogContent>
          <DialogTitle>First</DialogTitle>
          <button
            onClick={() => {
              setFirst(false)
              setSecond(true)
            }}
          >
            Next
          </button>
        </DialogContent>
      </Dialog>
      <Dialog open={second} onOpenChange={setSecond}>
        <DialogContent>
          <DialogTitle>Second</DialogTitle>
          <input aria-label="second field" />
        </DialogContent>
      </Dialog>
    </div>
  )
}

function OpenerGetsDisabled() {
  const [open, setOpen] = React.useState(false)
  const [disabled, setDisabled] = React.useState(false)
  return (
    <div data-testid="bar">
      <button disabled={disabled} onClick={() => setOpen(true)}>
        Opener
      </button>
      <button>Neighbour</button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogTitle>Busy</DialogTitle>
          <button onClick={() => setDisabled(true)}>Done</button>
        </DialogContent>
      </Dialog>
    </div>
  )
}

describe("dialog focus is not stolen back", () => {
  it("leaves the focus where the action put it (an editor outside)", async () => {
    render(<ActionFocusesElsewhere />)
    const opener = screen.getByText("Create note")
    opener.focus()
    fireEvent.click(opener)
    await dialogEl()
    fireEvent.click(screen.getByText("Create"))
    await until(() => dialogNow() === null)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 100))
    })
    expect(document.activeElement).toBe(screen.getByLabelText("editor"))
  })

  it("leaves the focus in a second dialog opened by the first", async () => {
    render(<NestedDialogs />)
    const opener = screen.getByText("Open first")
    opener.focus()
    fireEvent.click(opener)
    await dialogEl()
    fireEvent.click(screen.getByText("Next"))
    await until(() => document.querySelectorAll("[role=dialog]").length === 1)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 100))
    })
    const second = document.querySelector("[role=dialog]")!
    expect(second.textContent).toContain("Second")
    expect(second.contains(document.activeElement)).toBe(true)
  })

  it("never focuses an opener that became disabled; a neighbour gets it", async () => {
    render(<OpenerGetsDisabled />)
    const opener = screen.getByText("Opener")
    opener.focus()
    fireEvent.click(opener)
    await dialogEl()
    fireEvent.click(screen.getByText("Done"))
    fireEvent.keyDown(await dialogEl(), { key: "Escape" })
    await until(() => dialogNow() === null)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 100))
    })
    expect(document.activeElement).not.toBe(opener)
    expect(document.activeElement).toBe(screen.getByText("Neighbour"))
  })
})

describe("dialog focus return", () => {
  it("returns focus to the menu trigger after Escape on a dialog opened from a menu item", async () => {
    render(<MenuOpensDialog />)
    const trigger = screen.getByText("New")
    trigger.focus()
    fireEvent.keyDown(trigger, { key: "Enter" })
    fireEvent.click(await screen.findByText("Database"))
    await dialogEl()
    fireEvent.keyDown(await dialogEl(), { key: "Escape" })
    await until(() => dialogNow() === null)
    await until(() => document.activeElement === trigger)
  })

  it("returns focus to the button that opened the dialog (Escape and Cancel)", async () => {
    render(<MenuOpensDialog />)
    const trigger = screen.getByText("New")
    for (const closeWith of ["escape", "cancel"] as const) {
      trigger.focus()
      fireEvent.keyDown(trigger, { key: "Enter" })
      fireEvent.click(await screen.findByText("Database"))
      const dialog = await dialogEl()
      if (closeWith === "escape") fireEvent.keyDown(dialog, { key: "Escape" })
      else fireEvent.click(screen.getByText("Cancel"))
      await until(() => dialogNow() === null)
      await until(() => document.activeElement === trigger)
    }
  })

  it("returns focus to a plain opener button after Escape", async () => {
    render(<PlainButtonOpensDialog />)
    const opener = screen.getByText("Add card")
    opener.focus()
    fireEvent.click(opener)
    const dialog = await dialogEl()
    fireEvent.keyDown(dialog, { key: "Escape" })
    await until(() => dialogNow() === null)
    await until(() => document.activeElement === opener)
  })

  it("falls back to a neighbour when the opener is gone", async () => {
    render(<PlainButtonOpensDialog />)
    const opener = screen.getByText("Add card")
    opener.focus()
    fireEvent.click(opener)
    await dialogEl()
    fireEvent.click(screen.getByText("Remove opener and close"))
    fireEvent.keyDown(await dialogEl(), { key: "Escape" })
    await until(() => dialogNow() === null)
    await until(() => document.activeElement === screen.getByText("Sibling"))
  })

  it("returns focus to the element that replaced the opener while the dialog was open", async () => {
    function Replaced() {
      const [open, setOpen] = React.useState(false)
      const [version, setVersion] = React.useState(1)
      return (
        <>
          <div>
            <button key={version} onClick={() => setOpen(true)}>{`Note ${version}`}</button>
          </div>
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogContent>
              <DialogTitle>Settings</DialogTitle>
              <button onClick={() => setVersion(2)}>Rebuild</button>
            </DialogContent>
          </Dialog>
          <button>Elsewhere</button>
        </>
      )
    }
    render(<Replaced />)
    const old = screen.getByText("Note 1")
    old.focus()
    fireEvent.click(old)
    await dialogEl()
    fireEvent.click(screen.getByText("Rebuild"))
    // The new element need not be a neighbour of the old one, as in a rebuilt editor.
    const next = screen.getByText("Elsewhere")
    setFocusSuccessor(old, next)
    fireEvent.keyDown(await dialogEl(), { key: "Escape" })
    await until(() => dialogNow() === null)
    await until(() => document.activeElement === next)
  })
})
