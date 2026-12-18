// @vitest-environment happy-dom

import { cleanup, render } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"

import type { TreeItem } from "../sidebar-tree"
import { suggestNotes } from "../tiptap/link-suggestions"
import { useLinkSuggestionSources } from "./use-link-suggestion-sources"

function Harness({ vault, items }: { vault: string | null; items: TreeItem[] }) {
  useLinkSuggestionSources(vault, items)
  return null
}

afterEach(() => {
  cleanup()
})

describe("useLinkSuggestionSources", () => {
  it("collects markdown notes, strips vault prefix, disambiguates duplicates, and refreshes on tree change", () => {
    const initialTree: TreeItem[] = [
      {
        id: "f1",
        path: "/vault/Work",
        name: "Work",
        type: "folder",
        children: [
          { id: "n1", path: "/vault/Work/Plan.md", name: "Plan.md", type: "file" },
          { id: "n2", path: "/vault/Work/Notes.md", name: "Notes.md", type: "file" },
          { id: "c1", path: "/vault/Work/Board.canvas", name: "Board.canvas", type: "canvas" },
        ],
      },
      {
        id: "f2",
        path: "/vault/Home",
        name: "Home",
        type: "folder",
        children: [{ id: "n3", path: "/vault/Home/Notes.md", name: "Notes.md", type: "file" }],
      },
    ]

    const { rerender } = render(<Harness vault="/vault" items={initialTree} />)

    // Unique note name uses bare name as value; non-.md canvas is excluded.
    expect(suggestNotes("Plan")).toEqual([{ value: "Plan", label: "Plan", detail: "Work" }])
    expect(suggestNotes("Board")).toEqual([])

    // Duplicate note names use vault-relative paths as value.
    const dupes = suggestNotes("Notes")
    expect(dupes).toEqual([
      { value: "Home/Notes", label: "Notes", detail: "Home" },
      { value: "Work/Notes", label: "Notes", detail: "Work" },
    ])

    // Updating treeItems refreshes suggestions.
    const nextTree: TreeItem[] = [
      ...initialTree,
      { id: "n4", path: "/vault/Journal.md", name: "Journal.md", type: "file" },
    ]
    rerender(<Harness vault="/vault" items={nextTree} />)
    expect(suggestNotes("Journal")).toEqual([
      { value: "Journal", label: "Journal", detail: undefined },
    ])
  })
})
