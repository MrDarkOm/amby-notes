// @vitest-environment happy-dom
// Enter in the text field of a property starts a new line. A line break left at the end is an Enter
// pressed to confirm, so it is not saved; one between the lines is a part of the value.
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"

import "@/lib/i18n"
import { FrontmatterPropertyRow } from "./info-frontmatter-rows"

afterEach(cleanup)

function setup(value: string) {
  const onSave = vi.fn().mockResolvedValue(undefined)
  render(
    <FrontmatterPropertyRow
      property={{ key: "place", value, valueKind: "text" }}
      propertyType="text"
      settings=""
      onSave={onSave}
    />,
  )
  return { onSave, field: screen.getByRole("textbox") }
}

it("drops the line break left at the end and keeps the one inside", () => {
  const { onSave, field } = setup("Kyiv")
  fireEvent.change(field, { target: { value: "Lviv\nOdesa\n" } })
  fireEvent.blur(field)
  expect(onSave).toHaveBeenCalledExactlyOnceWith("Lviv\nOdesa")
})

it("saves nothing when only a line break was added", () => {
  const { onSave, field } = setup("Kyiv")
  fireEvent.change(field, { target: { value: "Kyiv\n" } })
  fireEvent.blur(field)
  expect(onSave).not.toHaveBeenCalled()
})

it("leaves a value that came with a line break at its end alone", () => {
  const { onSave, field } = setup("Kyiv\n")
  fireEvent.blur(field)
  expect(onSave).not.toHaveBeenCalled()
})
