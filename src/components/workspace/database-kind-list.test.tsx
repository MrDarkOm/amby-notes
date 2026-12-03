// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import "@/lib/i18n"
import { DatabaseKindList } from "./database-kind-list"

afterEach(cleanup)

describe("DatabaseKindList", () => {
  it("is a radio group with Empty first and the chosen kind checked", () => {
    render(<DatabaseKindList value="empty" onChange={vi.fn()} />)
    const radios = screen.getAllByRole("radio")
    expect(radios.map((radio) => radio.getAttribute("data-database-kind"))).toEqual([
      "empty",
      "taskBoard",
    ])
    expect(radios.map((radio) => radio.getAttribute("aria-checked"))).toEqual(["true", "false"])
    expect(screen.getByRole("radiogroup").getAttribute("aria-label")).toBeTruthy()
    expect(radios.map((radio) => radio.tabIndex)).toEqual([0, -1])
  })

  it("chooses by click and by arrow keys, wrapping around", () => {
    const onChange = vi.fn()
    render(<DatabaseKindList value="empty" onChange={onChange} />)
    const [empty, board] = screen.getAllByRole("radio")
    fireEvent.click(board)
    expect(onChange).toHaveBeenLastCalledWith("taskBoard")
    fireEvent.keyDown(empty, { key: "ArrowDown" })
    expect(onChange).toHaveBeenLastCalledWith("taskBoard")
    fireEvent.keyDown(empty, { key: "ArrowUp" })
    expect(onChange).toHaveBeenLastCalledWith("taskBoard")
    fireEvent.keyDown(board, { key: "ArrowRight" })
    expect(onChange).toHaveBeenLastCalledWith("empty")
  })
})
