// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { StrictMode, useState } from "react"
import { afterEach, expect, it, vi } from "vitest"
import { MenuItem, MenuLabel, MenuSeparator, MenuSurface } from "./menu"

afterEach(cleanup)

it("shares the menu appearance and restores focus after roving and dismissing", async () => {
  const select = vi.fn()
  function Example() {
    const [open, setOpen] = useState(false)
    return (
      <>
        <button onClick={() => setOpen(true)}>Open</button>
        {open && (
          <MenuSurface aria-label="Actions" onEscape={() => setOpen(false)}>
            <MenuLabel>Note</MenuLabel>
            <MenuItem onClick={select}>Edit</MenuItem>
            <MenuSeparator />
            <MenuItem disabled>Disabled</MenuItem>
            <MenuItem variant="destructive" inset={false} onClick={select}>
              Remove
            </MenuItem>
          </MenuSurface>
        )}
      </>
    )
  }
  render(
    <StrictMode>
      <Example />
    </StrictMode>,
  )
  const opener = screen.getByRole("button", { name: "Open" })
  opener.focus()
  fireEvent.click(opener)
  expect(screen.getByRole("menu").classList.contains("bg-surface-overlay")).toBe(true)
  expect(screen.getByRole("separator")).toBeTruthy()
  expect(screen.getByText("Note").classList.contains("font-medium")).toBe(true)
  const [first, disabled, last] = screen.getAllByRole("menuitem")
  expect(last.dataset.variant).toBe("destructive")
  expect(last.hasAttribute("data-inset")).toBe(false)
  expect((disabled as HTMLButtonElement).disabled).toBe(true)
  expect(document.activeElement).toBe(first)
  expect(first.tabIndex).toBe(0)
  expect(last.tabIndex).toBe(-1)
  fireEvent.keyDown(first, { key: "ArrowDown" })
  expect(document.activeElement).toBe(last)
  expect(first.tabIndex).toBe(-1)
  expect(last.tabIndex).toBe(0)
  fireEvent.keyDown(last, { key: "ArrowDown" })
  expect(document.activeElement).toBe(first)
  fireEvent.keyDown(first, { key: "End" })
  expect(document.activeElement).toBe(last)
  fireEvent.keyDown(last, { key: "Home" })
  expect(document.activeElement).toBe(first)
  fireEvent.keyDown(first, { key: " " })
  fireEvent.keyDown(first, { key: "Enter" })
  expect(select).toHaveBeenCalledTimes(2)
  fireEvent.keyDown(first, { key: "ArrowUp" })
  expect(document.activeElement).toBe(last)
  fireEvent.keyDown(last, { key: "Escape" })
  await act(async () => {})
  expect(screen.queryByRole("menu")).toBeNull()
  expect(document.activeElement).toBe(opener)
})
