// @vitest-environment happy-dom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

import i18n from "@/lib/i18n"
import { useSettingsStore } from "./use-settings-store"
import { SidebarSearch } from "./sidebar-search"
import type { TreeItem } from "./sidebar-tree"

const TREE: TreeItem[] = [
  {
    id: "projects",
    path: "/vault/Projects",
    name: "Projects",
    type: "folder",
    children: [
      { id: "p1", path: "/vault/Projects/Roadmap.md", name: "Roadmap.md", type: "file" },
      {
        id: "p2",
        path: "/vault/Projects/my-roadmap-notes.md",
        name: "my-roadmap-notes.md",
        type: "file",
      },
      { id: "p3", path: "/vault/Projects/road.md", name: "road.md", type: "file" },
    ],
  },
  { id: "root-note", path: "/vault/road-summary.md", name: "road-summary.md", type: "file" },
]

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe("SidebarSearch", () => {
  it("ranks exact/prefix Quick Open matches ahead of substring matches", () => {
    render(<SidebarSearch items={TREE} vault="/vault" onSelect={vi.fn()} onCreateNote={vi.fn()} />)

    const input = screen.getByRole("combobox")
    fireEvent.change(input, { target: { value: "road" } })

    const options = screen.getAllByRole("option")
    const labels = options.map((el) => el.textContent ?? "")
    // Prefix matches rank ahead of substring matches, preserving rankQuickOpenFiles order.
    expect(labels).toEqual([
      "road-summary.md",
      "Roadmap.mdProjects",
      "road.mdProjects",
      "my-roadmap-notes.mdProjects",
    ])
  })

  it("lists matching plugin commands after the files and runs the chosen one", () => {
    const run = vi.fn()
    const command = { key: "me.voice:road", pluginName: "Voice", shortcut: null, run }
    render(
      <SidebarSearch
        items={TREE}
        vault="/vault"
        onSelect={vi.fn()}
        commands={[
          { ...command, title: "Record the road" },
          { ...command, key: "me.voice:other", title: "Something else" },
        ]}
      />,
    )
    const input = screen.getByRole("combobox")
    expect(screen.queryByText("Record the road")).toBeNull()
    fireEvent.change(input, { target: { value: "road" } })
    const options = screen.getAllByRole("option")
    expect(options).toHaveLength(5)
    expect(options[4].textContent).toContain("Record the road")
    for (let i = 0; i < 4; i++) fireEvent.keyDown(input, { key: "ArrowDown" })
    fireEvent.keyDown(input, { key: "Enter" })
    expect(run).toHaveBeenCalledOnce()
  })

  it("merges index search results with tree paths after debounce", async () => {
    vi.useFakeTimers()
    const searchNotes = vi.fn(async () => [
      {
        note: { id: "p1", path: "/vault/Projects/Roadmap.md", title: "Roadmap.md", wordCount: 42 },
        matchType: "content" as const,
        snippet: "Q4 milestone",
        score: 1,
      },
    ])

    render(
      <SidebarSearch items={TREE} vault="/vault" onSelect={vi.fn()} searchNotes={searchNotes} />,
    )

    const input = screen.getByRole("combobox")
    fireEvent.change(input, { target: { value: "milestone" } })

    await act(async () => {
      await vi.advanceTimersByTimeAsync(250)
    })

    expect(searchNotes).toHaveBeenCalledWith("milestone")
    const option = screen.getByRole("option")
    expect(option.textContent).toContain("Roadmap.md")
    expect(option.textContent).toContain("Projects")
    expect(option.textContent).toContain("Q4 milestone")
  })
})

describe("SidebarSearch with the built-in browser", () => {
  it("offers to open a typed address, and Enter opens it when no file matches", () => {
    const onOpenAddress = vi.fn()
    render(
      <SidebarSearch
        items={TREE}
        vault="/vault"
        onSelect={vi.fn()}
        onCreateNote={vi.fn()}
        onOpenAddress={onOpenAddress}
      />,
    )
    const input = screen.getByRole("combobox")
    fireEvent.change(input, { target: { value: "road" } })
    expect(screen.queryByText("https://road/")).toBeNull()
    fireEvent.change(input, { target: { value: "example.com" } })
    expect(screen.getByText("https://example.com/")).toBeTruthy()
    fireEvent.keyDown(input, { key: "Enter" })
    expect(onOpenAddress).toHaveBeenCalledWith("https://example.com/")
  })
})

describe("SidebarSearch address row among text matches", () => {
  it("stands above matches found inside notes, and Enter opens the address", async () => {
    const onOpenAddress = vi.fn()
    const searchNotes = vi.fn().mockResolvedValue([
      {
        note: { id: "root-note", path: "/vault/road-summary.md", title: "road-summary" },
        matchType: "content",
        snippet: "see example.com",
      },
    ])
    render(
      <SidebarSearch
        items={TREE}
        vault="/vault"
        onSelect={vi.fn()}
        onCreateNote={vi.fn()}
        searchNotes={searchNotes}
        onOpenAddress={onOpenAddress}
      />,
    )
    const input = screen.getByRole("combobox")
    fireEvent.change(input, { target: { value: "example.com" } })
    await screen.findByText("road-summary.md")
    expect(screen.getAllByRole("option")[0].textContent).toContain("https://example.com/")
    fireEvent.keyDown(input, { key: "Enter" })
    expect(onOpenAddress).toHaveBeenCalledWith("https://example.com/")
  })
})

describe("SidebarSearch web search row", () => {
  const show = (onOpenAddress: (address: string) => void, onSelect = vi.fn()) =>
    render(
      <SidebarSearch
        items={TREE}
        vault="/vault"
        onSelect={onSelect}
        onCreateNote={vi.fn()}
        onOpenAddress={onOpenAddress}
      />,
    )
  const searched = (text: string) => `https://www.google.com/search?q=${encodeURIComponent(text)}`

  it.each([
    ["duckduckgo", "https://duckduckgo.com/?q=a%20%26%20b"],
    ["bing", "https://www.bing.com/search?q=a%20%26%20b"],
  ] as const)("searches with the chosen engine, %s", (webSearchEngine, address) => {
    const before = useSettingsStore.getState().prefs
    useSettingsStore.setState({ prefs: { ...before, webSearchEngine } })
    const onOpenAddress = vi.fn()
    show(onOpenAddress)
    const input = screen.getByRole("combobox")
    fireEvent.change(input, { target: { value: "a & b" } })
    fireEvent.keyDown(input, { key: "Enter" })
    expect(onOpenAddress).toHaveBeenCalledWith(address)
    useSettingsStore.setState({ prefs: before })
  })

  it("offers to search the web for any query, and Enter does so when nothing is found", () => {
    const onOpenAddress = vi.fn()
    show(onOpenAddress)
    const input = screen.getByRole("combobox")
    fireEvent.change(input, { target: { value: "Пщщпду ком" } })
    expect(screen.getByText(i18n.t("webTab.searchInBrowser"))).toBeTruthy()
    fireEvent.keyDown(input, { key: "Enter" })
    expect(onOpenAddress).toHaveBeenCalledWith(searched("Пщщпду ком"))
  })

  it("leaves Enter to the matching file", () => {
    const onOpenAddress = vi.fn()
    const onSelect = vi.fn()
    show(onOpenAddress, onSelect)
    const input = screen.getByRole("combobox")
    fireEvent.change(input, { target: { value: "road" } })
    fireEvent.keyDown(input, { key: "Enter" })
    expect(onSelect).toHaveBeenCalledWith("root-note")
    expect(onOpenAddress).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText(i18n.t("webTab.searchInBrowser")))
    expect(onOpenAddress).toHaveBeenCalledWith(searched("road"))
  })

  it("offers nothing without the browser", () => {
    render(<SidebarSearch items={TREE} vault="/vault" onSelect={vi.fn()} />)
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "road" } })
    expect(screen.queryByText(i18n.t("webTab.searchInBrowser"))).toBeNull()
  })
})
