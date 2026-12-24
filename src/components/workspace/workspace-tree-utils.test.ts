import { describe, it, expect } from "vitest"
import {
  wsPathDir,
  wsPathBase,
  wsPathStem,
  isSuperNoteItem,
  isSuperCanvasItem,
  isSuperSketchItem,
  noteLayerPath,
  canvasLayerPath,
  sketchLayerPath,
  flattenFileItems,
  flattenTree,
  findTreeItem,
  updateInTree,
  applyIconOverrides,
  getPrimaryLayerForItem,
  nextAvailableNoteName,
  treeItemLayers,
} from "./workspace-tree-utils"
import type { TreeItem } from "./sidebar-tree"

// ── helpers ───────────────────────────────────────────────────────────────────

const file = (id: string, name = id, path = `/${id}.md`): TreeItem => ({
  id,
  name,
  path,
  type: "file",
  icon: "file",
})

const folder = (id: string, children: TreeItem[] = []): TreeItem => ({
  id,
  name: id,
  path: `/${id}`,
  type: "folder",
  icon: "folder",
  children,
})

describe("treeItemLayers", () => {
  it("detects bundled layers independently of the row's selected primary layer", () => {
    const item: TreeItem = {
      id: "project",
      name: "Project",
      path: "/Project/Project.excalidraw",
      type: "file",
      bundleMembers: [
        { id: "db", name: "Project", path: "/Project/Project.json", type: "database" },
      ],
    }
    const stale = { note: true, canvas: false, sketch: true, database: true }
    expect(treeItemLayers(item, stale)).toEqual({
      note: false,
      canvas: false,
      sketch: true,
      database: true,
    })
    expect(treeItemLayers({ ...item, path: "/Project/Project.md", type: "sketch" })).toMatchObject({
      note: true,
      database: true,
    })
  })

  it("detects a new database before opening it, with a text layer available to add", () => {
    const row: TreeItem = { id: "db", name: "Db", path: "/Db", type: "database", bundleMembers: [] }
    const stale = { note: true, canvas: false, sketch: false, database: true }
    expect(treeItemLayers(row, stale)).toEqual({
      note: false,
      canvas: false,
      sketch: false,
      database: true,
    })
  })
})

// ── wsPath* ───────────────────────────────────────────────────────────────────

describe("wsPathDir", () => {
  it("returns the directory portion", () => {
    expect(wsPathDir("/vault/sub/note.md")).toBe("/vault/sub")
  })
  it("returns empty string for a filename with no directory", () => {
    expect(wsPathDir("note.md")).toBe("")
  })
  it("handles Windows backslashes (finds index via normalized path, slices original)", () => {
    // Implementation normalizes only to find the separator index, then slices the
    // original string — so the result preserves backslashes.
    expect(wsPathDir("C:\\vault\\note.md")).toBe("C:\\vault")
  })
})

describe("wsPathBase", () => {
  it("returns the filename", () => {
    expect(wsPathBase("/vault/sub/note.md")).toBe("note.md")
  })
  it("handles Windows backslashes", () => {
    expect(wsPathBase("C:\\vault\\note.md")).toBe("note.md")
  })
})

describe("wsPathStem", () => {
  it("strips the extension", () => {
    expect(wsPathStem("/vault/note.md")).toBe("note")
  })
  it("handles filenames without extension", () => {
    expect(wsPathStem("/vault/README")).toBe("README")
  })
})

describe("nextAvailableNoteName", () => {
  it("adds an incrementing suffix when the default name is already used", () => {
    const tree: TreeItem[] = [
      file("first", "Без названия", "/vault/Без названия.md"),
      file("second", "Без названия 1", "/vault/Без названия 1.md"),
    ]

    expect(nextAvailableNoteName(tree, "/vault", "Без названия")).toBe("Без названия 2")
  })

  it("checks notes and folders in a nested bundle directory", () => {
    const tree: TreeItem[] = [
      folder("Project", [file("child", "Без названия", "/vault/Project/Без названия.md")]),
      { ...folder("Без названия", []), path: "/vault/Без названия" },
    ]

    expect(nextAvailableNoteName(tree, "/vault/Project", "Без названия")).toBe("Без названия 1")
    expect(nextAvailableNoteName(tree, "/vault", "Без названия")).toBe("Без названия 1")
  })

  it("treats a bundle main note as occupying its sibling folder name", () => {
    const tree: TreeItem[] = [file("bundle", "Без названия", "/vault/Без названия/Без названия.md")]

    expect(nextAvailableNoteName(tree, "/vault", "Без названия")).toBe("Без названия 1")
  })

  it("accounts for names reserved by concurrent creations", () => {
    const reserved = new Set(["Без названия"])
    expect(nextAvailableNoteName([], "/vault", "Без названия", reserved)).toBe("Без названия 1")
  })
})

describe("isSuperNoteItem", () => {
  it("recognizes a bundle's same-named main note", () => {
    expect(isSuperNoteItem({ type: "file", path: "/vault/Project/Project.md" })).toBe(true)
  })

  it("does not mark a loose note or a note in an unrelated folder as a supernote", () => {
    expect(isSuperNoteItem({ type: "file", path: "/vault/Project.md" })).toBe(false)
    expect(isSuperNoteItem({ type: "file", path: "/vault/Projects/Project.md" })).toBe(false)
  })

  it("never marks folders as supernotes", () => {
    expect(isSuperNoteItem({ type: "folder", path: "/vault/Project/Project.md" })).toBe(false)
  })
})

describe("isSuperCanvasItem", () => {
  it("recognizes a bundle's same-named main canvas", () => {
    expect(isSuperCanvasItem({ type: "canvas", path: "/vault/Diagram/Diagram.canvas" })).toBe(true)
  })

  it("does not mark a loose canvas as a supercanvas", () => {
    expect(isSuperCanvasItem({ type: "canvas", path: "/vault/Diagram.canvas" })).toBe(false)
  })
})

describe("isSuperSketchItem", () => {
  it("recognizes a bundle's same-named main sketch", () => {
    expect(isSuperSketchItem({ type: "sketch", path: "/vault/Drawing/Drawing.excalidraw" })).toBe(
      true,
    )
  })

  it("does not mark a loose sketch as a supersketch", () => {
    expect(isSuperSketchItem({ type: "sketch", path: "/vault/Drawing.excalidraw" })).toBe(false)
  })
})

describe("noteLayerPath", () => {
  it("builds the sidecar note path for a canvas", () => {
    expect(noteLayerPath("/vault/notes/my-canvas.canvas")).toBe("/vault/notes/my-canvas.md")
  })

  it("handles root-level files without leading slashes", () => {
    expect(noteLayerPath("my-canvas.canvas")).toBe("my-canvas.md")
  })

  it("returns markdown path unchanged", () => {
    expect(noteLayerPath("my-note.md")).toBe("my-note.md")
  })

  it("builds the sidecar note path for a container directory", () => {
    expect(noteLayerPath("/vault/Projects")).toBe("/vault/Projects/Projects.md")
  })
})

describe("canvasLayerPath", () => {
  it("builds the sidecar canvas path", () => {
    expect(canvasLayerPath("/vault/notes/my-note.md")).toBe("/vault/notes/my-note.canvas")
  })

  it("handles root-level files without leading slashes", () => {
    expect(canvasLayerPath("my-note.md")).toBe("my-note.canvas")
  })

  it("returns canvas path unchanged", () => {
    expect(canvasLayerPath("my-canvas.canvas")).toBe("my-canvas.canvas")
  })

  it("builds the sidecar canvas path for a container directory", () => {
    expect(canvasLayerPath("/vault/Projects")).toBe("/vault/Projects/Projects.canvas")
  })
})

describe("sketchLayerPath", () => {
  it("builds the sidecar sketch path", () => {
    expect(sketchLayerPath("/vault/notes/my-note.md")).toBe("/vault/notes/my-note.excalidraw")
  })

  it("handles root-level files without leading slashes", () => {
    expect(sketchLayerPath("my-sketch.excalidraw")).toBe("my-sketch.excalidraw")
  })

  it("builds the sidecar sketch path for a container directory", () => {
    expect(sketchLayerPath("/vault/Projects")).toBe("/vault/Projects/Projects.excalidraw")
  })
})

// ── flattenFileItems ──────────────────────────────────────────────────────────

describe("flattenFileItems", () => {
  it("returns empty array for empty input", () => {
    expect(flattenFileItems([])).toEqual([])
  })

  it("collects direct file children", () => {
    const items = [file("a"), file("b")]
    expect(flattenFileItems(items).map((i) => i.id)).toEqual(["a", "b"])
  })

  it("collects nested files depth-first", () => {
    const items = [folder("dir", [file("a"), file("b")]), file("c")]
    expect(flattenFileItems(items).map((i) => i.id)).toEqual(["a", "b", "c"])
  })

  it("does not include folders", () => {
    const items = [folder("dir", [file("a")])]
    expect(flattenFileItems(items).every((i) => i.type === "file")).toBe(true)
  })
})

// ── flattenTree ───────────────────────────────────────────────────────────────

describe("flattenTree", () => {
  it("returns empty Set for empty input", () => {
    expect(flattenTree([])).toEqual(new Set())
  })

  it("collects all ids including folders and files", () => {
    const items = [folder("dir", [file("a")]), file("b")]
    const ids = flattenTree(items)
    expect(ids.has("dir")).toBe(true)
    expect(ids.has("a")).toBe(true)
    expect(ids.has("b")).toBe(true)
  })
})

// ── findTreeItem ──────────────────────────────────────────────────────────────

describe("findTreeItem", () => {
  const tree = [folder("dir", [file("a"), file("b")]), file("c")]

  it("finds a top-level item", () => {
    expect(findTreeItem(tree, "c")?.id).toBe("c")
  })

  it("finds a nested item", () => {
    expect(findTreeItem(tree, "a")?.id).toBe("a")
  })

  it("returns null for a missing id", () => {
    expect(findTreeItem(tree, "x")).toBeNull()
  })
})

// ── updateInTree ──────────────────────────────────────────────────────────────

describe("updateInTree", () => {
  it("updates a top-level item without mutating the original", () => {
    const tree = [file("a"), file("b")]
    const updated = updateInTree(tree, "a", (item) => ({ ...item, name: "A-renamed" }))
    expect(updated[0].name).toBe("A-renamed")
    expect(tree[0].name).toBe("a") // original unchanged
  })

  it("updates a nested item", () => {
    const tree = [folder("dir", [file("a")])]
    const updated = updateInTree(tree, "a", (item) => ({ ...item, name: "A-renamed" }))
    expect(updated[0].children?.[0].name).toBe("A-renamed")
  })

  it("leaves unmatched items unchanged", () => {
    const tree = [file("a"), file("b")]
    const updated = updateInTree(tree, "a", (item) => ({ ...item, name: "X" }))
    expect(updated[1].name).toBe("b")
  })
})

// ── applyIconOverrides ────────────────────────────────────────────────────────

describe("applyIconOverrides", () => {
  it("overrides an icon when the id is in the map", () => {
    const items = [file("a")]
    const result = applyIconOverrides(items, { a: "🌟" })
    expect(result[0].icon).toBe("🌟")
  })

  it("keeps the original icon when no override", () => {
    const items = [file("b")]
    const result = applyIconOverrides(items, {})
    expect(result[0].icon).toBe("file")
    expect(result).toBe(items)
    expect(result[0]).toBe(items[0])
  })

  it("applies overrides recursively into children", () => {
    const items = [folder("dir", [file("a")])]
    const result = applyIconOverrides(items, { a: "📄" })
    expect(result[0].children?.[0].icon).toBe("📄")
  })

  it("does not mutate the original items", () => {
    const items = [file("a")]
    applyIconOverrides(items, { a: "🌟" })
    expect(items[0].icon).toBe("file")
  })

  it("keeps unrelated branches referentially stable", () => {
    const items = [folder("dir", [file("a")]), folder("other", [file("b")])]
    const result = applyIconOverrides(items, { a: "🌟" })

    expect(result[0]).not.toBe(items[0])
    expect(result[1]).toBe(items[1])
  })

  it("updates database container to note when primary layer is editor", () => {
    const dbItem: TreeItem = {
      id: "database:PaLooVerse",
      path: "/vault/PaLooVerse",
      name: "PaLooVerse",
      type: "database",
      icon: "superdatabase",
      children: [file("child")],
    }
    const result = applyIconOverrides([dbItem], {}, { PaLooVerse: "editor" })
    expect(result[0].type).toBe("file")
    expect(result[0].icon).toBe("supernote")
  })

  it("updates note to database when primary layer is database", () => {
    const noteItem: TreeItem = {
      id: "note-1",
      path: "/vault/MyNote.md",
      name: "MyNote",
      type: "file",
      icon: "file",
    }
    const result = applyIconOverrides([noteItem], {}, { "note-1": "database" })
    expect(result[0].type).toBe("database")
    expect(result[0].icon).toBe("database")
  })
})

// ── primary layers: matching and work per item ──────────────────────────────

describe("applyIconOverrides with primary layers", () => {
  const item = (id: string, path: string, type: TreeItem["type"] = "file"): TreeItem => ({
    id,
    path,
    type,
    name: id,
    icon: type,
  })
  const samples: TreeItem[] = [
    item("01A", "/v/Area/Note.md"),
    item("01B", "/v/Area/Bundle/Bundle.md"),
    item("01C", "/v/Area/Board/Board.canvas", "canvas"),
    item("01D", "/v/Area/Drawing.excalidraw", "sketch"),
    item("01E", "/v/Area/Drawing.excalidraw.md", "sketch"),
    item("database:/v/Tasks", "/v/Tasks", "database"),
    item("canvas:/v/Plan.canvas", "/v/Plan.canvas", "canvas"),
    item("database:01F", "database:/v/Data", "database"),
    item("01G", "/home/john.doe/v/Folder", "database"),
    item("01H", "/v/Release 1.5 plan", "database"),
    item("01I", "/v/Release/v1.5", "database"),
    item("01J", "C:\\v\\Area\\Win.md"),
    item("01K", "C:\\v\\Area\\Pack\\Pack.md"),
    item("01L", "C:\\v\\Area\\Container", "database"),
    item("note.v2.md", "/v/a.b.md"),
    item("01M", "relative.md"),
    item("01N", "/v/Trailing/"),
  ]

  /** Every spelling a stored preference may have for an item, and some it may not. */
  function keysFor({ id, path }: TreeItem): string[] {
    const strip = (value: string) => value.replace(/^(database|canvas|sketch):/u, "")
    const noExt = (value: string) => value.replace(/\.[^.]+$/u, "")
    const bases = [
      id,
      path,
      strip(id),
      strip(path),
      noExt(id),
      noExt(path),
      noExt(strip(id)),
      noExt(strip(path)),
      noteLayerPath(path),
      canvasLayerPath(path),
      sketchLayerPath(path),
      wsPathDir(path),
    ]
    return [...new Set(bases)]
      .flatMap((base) => [base, `database:${base}`, `canvas:${base}`, `sketch:${base}`])
      .filter(Boolean)
  }

  it("applies a layer to exactly the items the lookup of one item finds it for", () => {
    const pool = [...new Set(samples.flatMap(keysFor))]
    let matches = 0
    for (const key of pool) {
      const layers = { [key]: "canvas" }
      const result = applyIconOverrides(samples, {}, layers)
      samples.forEach((sample, index) => {
        const found = getPrimaryLayerForItem(sample, layers) === "canvas"
        if (found) matches++
        const changed = result[index] !== sample
        const differs = sample.type !== "canvas" || !sample.icon?.endsWith("canvas")
        const isContainerIcon = result[index]!.icon === "supercanvas"
        expect([key, sample.id, changed]).toEqual([
          key,
          sample.id,
          found && (differs || isContainerIcon),
        ])
      })
    }
    expect(matches).toBeGreaterThan(samples.length * 5)
  })

  it("keeps the precedence of the candidates", () => {
    const [note] = samples as [TreeItem]
    const layers = { "database:01A": "sketch", "/v/Area/Note": "canvas" }
    expect(applyIconOverrides([note], {}, layers)[0]!.type).toBe("canvas")
    expect(applyIconOverrides([note], {}, { ...layers, "01A": "database" })[0]!.type).toBe(
      "database",
    )
  })

  it("ignores a key with an empty value", () => {
    expect(applyIconOverrides(samples, {}, { "01A": "" })).toBe(samples)
  })

  function counted(path: string): { entry: TreeItem; reads: () => number } {
    let reads = 0
    const entry: TreeItem = {
      id: "01Z",
      name: "n",
      type: "file",
      icon: "file",
      get path() {
        reads++
        return path
      },
    }
    return { entry, reads: () => reads }
  }

  it("does not look at any item when there is nothing to apply", () => {
    const { entry, reads } = counted("/v/n.md")
    const items = [{ id: "folder:/v", name: "v", path: "/v", type: "folder", children: [entry] }]
    expect(applyIconOverrides(items as TreeItem[], {}, {})).toBe(items)
    expect(applyIconOverrides(items as TreeItem[], {})).toBe(items)
    expect(reads()).toBe(0)
  })

  it("does not build the candidates of an item no preference can name", () => {
    const { entry, reads } = counted("/v/n.md")
    const items = [entry]
    expect(applyIconOverrides(items, {}, { "/v/other.md": "canvas" })).toBe(items)
    expect(reads()).toBeLessThanOrEqual(3)
  })
})
