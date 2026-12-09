// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { Button } from "./button"
import { IconButton, MotionIconButton } from "./icon-button"
import {
  Badge,
  Card,
  Chip,
  EmptyState,
  Kbd,
  ListRow,
  Panel,
  Separator,
  Skeleton,
  Spinner,
} from "./primitives"
import { Checkbox, Textarea } from "./form-controls"

afterEach(cleanup)

it.each([
  ["ghost", "hover:bg-surface-hover"],
  ["toolbar", "text-fg-muted"],
  ["danger", "text-danger"],
  ["link", "hover:underline"],
  ["row", "justify-start"],
] as const)("styles the %s button variant", (variant, className) => {
  render(<Button variant={variant}>Action</Button>)
  expect(screen.getByRole("button").classList.contains(className)).toBe(true)
})

it("uses the icon button label for both the accessible name and tooltip", () => {
  render(
    <IconButton label="Search" shortcut="⌘ K" size="icon-xs">
      <svg />
    </IconButton>,
  )
  const button = screen.getByRole("button", { name: "Search" })
  expect(button.getAttribute("data-amby-tooltip")).toBe("Search")
  expect(button.hasAttribute("title")).toBe(false)
  expect(button.getAttribute("data-amby-tooltip-shortcut")).toBe("⌘ K")
  expect(button.classList.contains("size-6")).toBe(true)
})

it("supports animated icon buttons without forwarding animation props to the DOM", () => {
  const click = vi.fn()
  const ref = vi.fn()
  render(
    <MotionIconButton
      label="New tab"
      legacyTitle
      ref={ref}
      whileTap={{ scale: 0.92 }}
      onClick={click}
    >
      <svg />
    </MotionIconButton>,
  )
  const button = screen.getByRole("button", { name: "New tab" })
  expect(ref).toHaveBeenCalledWith(button)
  expect(button.getAttribute("data-amby-tooltip")).toBe("New tab")
  expect(button.getAttribute("title")).toBe("New tab")
  expect(button.hasAttribute("whileTap")).toBe(false)
  fireEvent.click(button)
  expect(click).toHaveBeenCalledOnce()
})

it("renders semantic labels, keys, panels, and rows", () => {
  render(
    <>
      <Badge tone="accent">New</Badge>
      <Chip aria-pressed>Tag</Chip>
      <Kbd>Esc</Kbd>
      <Panel data-testid="panel">
        <Card data-testid="card">
          <ListRow>Row</ListRow>
        </Card>
      </Panel>
    </>,
  )
  expect(screen.getByText("New").classList.contains("bg-accent-soft")).toBe(true)
  expect(screen.getByRole("button", { pressed: true }).classList.contains("rounded-full")).toBe(
    true,
  )
  expect(screen.getByText("Esc").tagName).toBe("KBD")
  expect(screen.getByTestId("panel").classList.contains("bg-panel-bg")).toBe(true)
  expect(screen.getByTestId("card").classList.contains("border-line")).toBe(true)
  expect(screen.getByText("Row").classList.contains("min-w-0")).toBe(true)
})

it("renders actionable empty states and decorative or named loading indicators", () => {
  render(
    <>
      <EmptyState title="No notes" hint="Start here" action={<Button>Create</Button>} />
      <Spinner label="Loading notes" />
      <Skeleton data-testid="skeleton" />
      <Separator orientation="vertical" />
    </>,
  )
  expect(screen.getByRole("heading", { name: "No notes" })).toBeTruthy()
  expect(screen.getByText("Start here")).toBeTruthy()
  expect(screen.getByRole("button", { name: "Create" })).toBeTruthy()
  expect(screen.getByRole("status", { name: "Loading notes" })).toBeTruthy()
  expect(screen.getByTestId("skeleton").getAttribute("aria-hidden")).toBe("true")
  expect(screen.getByRole("separator").getAttribute("aria-orientation")).toBe("vertical")
})

it("supports native text entry and checkbox state", () => {
  const change = vi.fn()
  render(
    <>
      <Textarea aria-label="Notes" />
      <Checkbox aria-label="Include notes" onChange={change} />
    </>,
  )
  const textarea = screen.getByRole("textbox", { name: "Notes" })
  fireEvent.change(textarea, { target: { value: "draft" } })
  expect((textarea as HTMLInputElement).value).toBe("draft")
  const checkbox = screen.getByRole("checkbox", { name: "Include notes" })
  fireEvent.click(checkbox)
  expect((checkbox as HTMLInputElement).checked).toBe(true)
  expect(change).toHaveBeenCalledOnce()
})
