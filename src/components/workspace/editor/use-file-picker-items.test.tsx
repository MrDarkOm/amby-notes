// @vitest-environment happy-dom
import { renderHook } from "@testing-library/react"
import { expect, it } from "vitest"
import type { TreeItem } from "../sidebar-tree"
import { useFilePickerItems, type FilePickerMode } from "./use-file-picker-items"

const note = (id: string, path: string): TreeItem => ({
  id,
  path,
  name: path.split("/").pop()!.replace(".md", ""),
  type: "file",
  icon: "file",
})
const tree: TreeItem[] = [
  {
    id: "folder:/v/Work",
    path: "/v/Work",
    name: "Work",
    type: "folder",
    icon: "folder",
    children: [note("a", "/v/Work/Alpha.md"), note("b", "/v/Work/Beta.md")],
  },
  note("c", "/v/Gamma.md"),
]

function picker(treeItems: TreeItem[], start: FilePickerMode | null = null) {
  return renderHook(
    ({ mode, query }: { mode: FilePickerMode | null; query: string }) =>
      useFilePickerItems({ mode, query, treeItems, documentId: "a", vault: "/v" }).map(
        (item) => item.id,
      ),
    { initialProps: { mode: start, query: "" } },
  )
}

it("does not walk the vault while the picker is closed", () => {
  const untouched = new Proxy(tree, {
    get: () => {
      throw new Error("the tree was read")
    },
  })
  expect(picker(untouched).result.current).toEqual([])
})

it("offers folders to move into, and other notes to merge with", () => {
  expect(picker(tree, "move").result.current).toEqual(["folder:/v/Work"])
  expect(picker(tree, "merge").result.current).toEqual(["b", "c"])
})

it("searches names and paths inside the vault without letter case", () => {
  const { result, rerender } = picker(tree, "merge")
  rerender({ mode: "merge", query: " GAM " })
  expect(result.current).toEqual(["c"])
  rerender({ mode: "merge", query: "work" })
  expect(result.current).toEqual(["b"])
})

it("keeps the list it showed while it closes", () => {
  const { result, rerender } = picker(tree, "merge")
  rerender({ mode: "merge", query: "beta" })
  rerender({ mode: null, query: "" })
  expect(result.current).toEqual(["b"])
  rerender({ mode: "move", query: "" })
  expect(result.current).toEqual(["folder:/v/Work"])
})
