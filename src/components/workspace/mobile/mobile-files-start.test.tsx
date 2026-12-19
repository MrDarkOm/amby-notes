// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import "@/lib/i18n"
import type { TreeItem } from "../sidebar-tree"
import { MobileFilesStart } from "./mobile-files-start"

const items: TreeItem[] = [
  {
    id: "dir",
    name: "Projects",
    path: "/v/Projects",
    type: "folder",
    children: [{ id: "n1", name: "Plan", path: "/v/Projects/Plan.md", type: "file" }],
  },
  { id: "n2", name: "Checklist", path: "/v/Checklist.md", type: "file" },
]

describe("MobileFilesStart", () => {
  afterEach(cleanup)

  it("lists the vault root as touch rows and opens an item", () => {
    const onOpen = vi.fn()
    const { container } = render(<MobileFilesStart items={items} onOpen={onOpen} />)
    fireEvent.click(screen.getByRole("button", { name: /Projects/ }))
    fireEvent.click(screen.getByRole("button", { name: /Checklist/ }))
    expect(onOpen.mock.calls).toEqual([["dir"], ["n2"]])
    expect(container.textContent).not.toMatch(/Ctrl|⏎|esc/)
    expect(container.querySelector("kbd")).toBeNull()
  })

  it("offers no desktop creation actions", () => {
    render(<MobileFilesStart items={items} onOpen={vi.fn()} />)
    expect(screen.queryByText(/sketch|database|Go to file|набросок|базу/i)).toBeNull()
  })

  it("says so when the vault is empty", () => {
    render(<MobileFilesStart items={[]} onOpen={vi.fn()} />)
    expect(screen.getByText(/\+/)).toBeTruthy()
  })
})
