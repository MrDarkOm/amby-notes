import { describe, expect, it } from "vitest"
import { countFolderContents } from "./folder-view-utils"
import type { TreeItem } from "./sidebar-tree"

describe("countFolderContents", () => {
  it("counts notes and folders through the complete nested tree", () => {
    const folder: TreeItem = {
      id: "projects",
      path: "/vault/projects",
      name: "Projects",
      type: "folder",
      children: [
        {
          id: "projects/active",
          path: "/vault/projects/active",
          name: "Active",
          type: "folder",
          children: [
            {
              id: "note-1",
              path: "/vault/projects/active/one.md",
              name: "One.md",
              type: "file",
            },
          ],
        },
        {
          id: "supernote",
          path: "/vault/projects/supernote.md",
          name: "Supernote.md",
          type: "file",
          children: [
            {
              id: "nested-note",
              path: "/vault/projects/supernote/nested.md",
              name: "Nested.md",
              type: "file",
            },
          ],
        },
        {
          id: "canvas",
          path: "/vault/projects/map.canvas",
          name: "Map.canvas",
          type: "canvas",
        },
      ],
    }

    expect(countFolderContents(folder)).toEqual({ notes: 3, folders: 1 })
  })

  it("caches counts per TreeItem reference and recomputes for a new revision", () => {
    const first: TreeItem = {
      id: "root",
      path: "/vault/root",
      name: "Root",
      type: "folder",
      children: [{ id: "n1", path: "/vault/root/n1.md", name: "n1.md", type: "file" }],
    }
    const countsA = countFolderContents(first)
    const countsB = countFolderContents(first)
    expect(countsA).toBe(countsB)
    expect(countsA).toEqual({ notes: 1, folders: 0 })

    const nextRevision: TreeItem = {
      ...first,
      children: [
        ...(first.children ?? []),
        { id: "n2", path: "/vault/root/n2.md", name: "n2.md", type: "file" },
      ],
    }
    expect(countFolderContents(nextRevision)).toEqual({ notes: 2, folders: 0 })
  })
})
