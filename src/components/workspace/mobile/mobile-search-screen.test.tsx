// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import "@/lib/i18n"
import type { TreeItem } from "../sidebar-tree"
import { MobileSearchScreen } from "./mobile-search-screen"

const items: TreeItem[] = [
  {
    id: "dir",
    name: "Projects",
    path: "/v/Projects",
    type: "folder",
    children: [
      { id: "n1", name: "Release plan", path: "/v/Projects/Release plan.md", type: "file" },
    ],
  },
  { id: "n2", name: "Checklist", path: "/v/Checklist.md", type: "file" },
]

function setup(searchNotes = vi.fn().mockResolvedValue([])) {
  const onSelect = vi.fn()
  const onClose = vi.fn()
  const view = render(
    <MobileSearchScreen
      items={items}
      vault="/v"
      searchNotes={searchNotes}
      onSelect={onSelect}
      onClose={onClose}
    />,
  )
  return { onSelect, onClose, searchNotes, ...view }
}

describe("MobileSearchScreen", () => {
  beforeEach(() => {
    localStorage.clear()
    vi.useFakeTimers({ shouldAdvanceTime: true })
  })
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it("pins the query field on top and shows no keyboard hints", () => {
    const { container } = setup()
    const input = screen.getByRole("searchbox")
    expect(document.activeElement).toBe(input)
    expect(container.textContent).not.toMatch(/esc|⏎|↑↓|Ctrl/)
    expect(container.querySelector("kbd")).toBeNull()
  })

  it("opens a result found by name and remembers the query", async () => {
    const { onSelect } = setup()
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "release" } })
    const row = await screen.findByRole("button", { name: /Release plan/ })
    fireEvent.click(row)
    expect(onSelect).toHaveBeenCalledWith("n1")
    expect(JSON.parse(localStorage.getItem("amby.mobile.recentSearches") ?? "[]")).toEqual([
      "release",
    ])
  })

  it("lists text matches from the index under their own heading", async () => {
    const searchNotes = vi.fn().mockResolvedValue([
      {
        note: { id: "n2", path: "/v/Checklist.md", title: "Checklist", wordCount: 1 },
        matchType: "content",
        snippet: "offline mode",
        score: 1,
      },
    ])
    setup(searchNotes)
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "offline" } })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300)
    })
    expect(searchNotes).toHaveBeenCalledWith("offline")
    expect(await screen.findByText("offline mode")).toBeTruthy()
  })

  it("offers recent queries before anything is typed", () => {
    localStorage.setItem("amby.mobile.recentSearches", JSON.stringify(["offline", "release"]))
    setup()
    fireEvent.click(screen.getByRole("button", { name: "offline" }))
    expect((screen.getByRole("searchbox") as HTMLInputElement).value).toBe("offline")
  })

  it("closes from the close button", () => {
    const { onClose } = setup()
    fireEvent.click(screen.getByRole("button", { name: /Закрыть|Close/ }))
    expect(onClose).toHaveBeenCalled()
  })
})
