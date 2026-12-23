// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import i18n from "@/lib/i18n"
import { SidebarTree, type TreeItem } from "@/components/workspace/sidebar-tree"
import { useViewStateStore } from "@/components/workspace/use-view-state-store"

// Layout measurements are unavailable in happy-dom; render all visible rows.
vi.mock("@tanstack/react-virtual", () => ({
  useVirtualizer: ({ count }: { count: number }) => ({
    getTotalSize: () => count * 29,
    getVirtualItems: () =>
      Array.from({ length: count }, (_, index) => ({ key: index, index, start: index * 29 })),
    measureElement: () => {},
    scrollToIndex: () => {},
  }),
}))
vi.mock("@/components/workspace/tiptap/EmojiPickerPanel", () => ({
  EmojiPickerPanel: () => null,
}))

const items: TreeItem[] = [
  {
    id: "folder:/vault/projects",
    path: "/vault/projects",
    name: "Projects",
    type: "folder",
    children: [
      {
        id: "parent-note",
        path: "/vault/projects/Parent/Parent.md",
        name: "Parent",
        type: "file",
        children: [
          { id: "child", path: "/vault/projects/Parent/Child.md", name: "Child", type: "file" },
        ],
      },
    ],
  },
  { id: "leaf", path: "/vault/Leaf.md", name: "Leaf", type: "file" },
]

beforeEach(() => {
  useViewStateStore.setState({ closedTreeIds: new Set() })
})
afterEach(cleanup)

describe("sidebar tree interactions", () => {
  it.each([false, true])("offers only missing layers on a database bundle (%s)", (withSketch) => {
    const onAttachLayer = vi.fn()
    const onAttachSketch = vi.fn()
    const project: TreeItem = {
      id: "project",
      path: withSketch ? "/vault/Project/Project.excalidraw" : "/vault/Project",
      name: "Project",
      type: withSketch ? "sketch" : "database",
      ...(withSketch
        ? {
            bundleMembers: [
              {
                id: "db",
                path: "/vault/Project/Project.json",
                name: "Project",
                type: "database" as const,
              },
            ],
          }
        : {}),
    }
    const stale = { project: { note: true, database: true, canvas: false, sketch: withSketch } }
    const tree = (item: TreeItem) => (
      <SidebarTree
        items={[item]}
        selectedId={null}
        onSelect={vi.fn()}
        onAttachLayer={onAttachLayer}
        onAttachSketch={onAttachSketch}
        linkedLayersByDoc={stale}
        canCreateDatabaseLayer
      />
    )
    const openedMenu = () => {
      fireEvent.contextMenu(screen.getByRole("treeitem", { name: "Project" }), { button: 2 })
      fireEvent.keyDown(screen.getByRole("menuitem", { name: i18n.t("tree.attach") }), {
        key: "ArrowRight",
      })
    }
    const { rerender } = render(
      tree({
        ...project,
        path: "/vault/Project/Project.md",
        bundleMembers: project.bundleMembers ?? [],
      }),
    )
    openedMenu()
    expect(screen.queryByRole("menuitem", { name: i18n.t("tree.attachNote") })).toBeNull()
    fireEvent.keyDown(screen.getByRole("menuitem", { name: i18n.t("tree.attach") }), {
      key: "Escape",
    })

    rerender(tree({ ...project, bundleMembers: project.bundleMembers ?? [] }))
    openedMenu()
    expect(screen.queryByRole("menuitem", { name: i18n.t("tree.attachDatabase") })).toBeNull()
    expect(screen.queryByRole("menuitem", { name: i18n.t("tree.attachToNote") })).toBeNull()
    fireEvent.click(screen.getByRole("menuitem", { name: i18n.t("tree.attachNote") }))
    fireEvent.click(screen.getByRole("button", { name: i18n.t("tree.create") }))
    expect(onAttachLayer).toHaveBeenCalledWith("project", "note")
    expect(onAttachSketch).not.toHaveBeenCalled()
  })

  it("keeps editor focus when saved metadata refreshes the tree", async () => {
    const props = { items, selectedId: "leaf", onSelect: vi.fn() }
    const view = render(
      <>
        <SidebarTree {...props} />
        <textarea aria-label="Editor fixture" />
      </>,
    )
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 60))
    })
    const editor = screen.getByRole("textbox", { name: "Editor fixture" })
    editor.focus()
    view.rerender(
      <>
        <SidebarTree {...props} items={structuredClone(items)} />
        <textarea aria-label="Editor fixture" />
      </>,
    )
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 60))
    })
    expect(document.activeElement).toBe(editor)
  })

  it("keeps a single row in the tab order even after hiding the focused child", () => {
    render(<SidebarTree items={items} selectedId="child" onSelect={vi.fn()} />)
    const tree = screen.getByRole("tree")
    const stops = () =>
      [...tree.querySelectorAll("button")].filter((button) => button.tabIndex === 0)
    expect(stops()).toEqual([screen.getByRole("treeitem", { name: "Child" })])
    fireEvent.click(screen.getAllByRole("button", { name: i18n.t("tree.collapse") })[0])
    expect(stops()).toEqual([screen.getByRole("treeitem", { name: "Projects" })])
  })

  it("enters an unselected tree on a row and cancels multiple selection with Escape", () => {
    render(<SidebarTree items={items} selectedId={null} onSelect={vi.fn()} />)
    const folder = screen.getByRole("treeitem", { name: "Projects" })
    const leaf = screen.getByRole("treeitem", { name: "Leaf" })
    expect(folder.tabIndex).toBe(0)
    fireEvent.click(folder, { ctrlKey: true })
    fireEvent.click(leaf, { ctrlKey: true })
    expect(screen.getAllByRole("treeitem", { selected: true })).toHaveLength(2)
    fireEvent.keyDown(leaf, { key: "Escape" })
    expect(screen.getAllByRole("treeitem", { selected: true })).toEqual([leaf])
  })

  it("still moves focus between tree rows with the keyboard", async () => {
    render(<SidebarTree items={items} selectedId="leaf" onSelect={vi.fn()} />)
    const leaf = screen.getByRole("treeitem", { name: "Leaf" })
    leaf.focus()
    fireEvent.keyDown(leaf, { key: "ArrowUp" })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 60))
    })
    expect(document.activeElement).toBe(screen.getByRole("treeitem", { name: "Child" }))
  })

  it.each(["Leaf", "Parent", "Projects"])(
    "creates a note inside the context-menu target %s",
    async (name) => {
      const onNewFile = vi.fn()
      render(
        <SidebarTree items={items} selectedId={null} onSelect={vi.fn()} onNewFile={onNewFile} />,
      )
      fireEvent.contextMenu(screen.getByRole("treeitem", { name }), { button: 2 })
      fireEvent.keyDown(screen.getByRole("menuitem", { name: i18n.t("tree.nest") }), {
        key: "ArrowRight",
      })
      fireEvent.click(screen.getByRole("menuitem", { name: i18n.t("filesPanel.newNote") }))

      expect(onNewFile).not.toHaveBeenCalled()
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 100))
      })
      expect(onNewFile).toHaveBeenCalledWith(
        { Leaf: "leaf", Parent: "parent-note", Projects: "folder:/vault/projects" }[name],
      )
    },
  )

  it("keeps nested branches collapsed across tree unmounts and item refreshes", () => {
    const props = { items, selectedId: null, onSelect: vi.fn() }
    const first = render(<SidebarTree {...props} />)
    fireEvent.click(screen.getAllByRole("button", { name: i18n.t("tree.collapse") })[1])
    expect(screen.queryByRole("treeitem", { name: "Child" })).toBeNull()
    first.unmount()

    const second = render(<SidebarTree {...props} />)
    expect(screen.getByRole("treeitem", { name: "Projects" }).getAttribute("aria-expanded")).toBe(
      "true",
    )
    expect(screen.getByRole("treeitem", { name: "Parent" }).getAttribute("aria-expanded")).toBe(
      "false",
    )
    second.rerender(<SidebarTree {...props} items={structuredClone(items)} />)
    expect(screen.queryByRole("treeitem", { name: "Child" })).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: i18n.t("tree.collapse") }))
    second.unmount()
    render(<SidebarTree {...props} />)
    expect(screen.queryByRole("treeitem", { name: "Parent" })).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: i18n.t("tree.expand") }))
    expect(screen.queryByRole("treeitem", { name: "Child" })).toBeNull()
  })

  it("selects a collapsed folder without expanding it, while its arrow only expands", () => {
    useViewStateStore.getState().toggleTreeItem(items[0].id)
    const onSelect = vi.fn()
    render(<SidebarTree items={items} selectedId={null} onSelect={onSelect} />)
    fireEvent.click(screen.getByRole("treeitem", { name: "Projects" }))
    expect(onSelect).toHaveBeenCalledWith(items[0].id)
    expect(screen.queryByRole("treeitem", { name: "Parent" })).toBeNull()
    onSelect.mockClear()
    fireEvent.click(screen.getByRole("button", { name: i18n.t("tree.expand") }))
    expect(onSelect).not.toHaveBeenCalled()
    expect(screen.getByRole("treeitem", { name: "Parent" })).toBeTruthy()
  })

  it("supports Cmd/Ctrl multi-selection and Shift range selection", () => {
    const onSelect = vi.fn()
    render(<SidebarTree items={items} selectedId={null} onSelect={onSelect} />)

    const leaf = screen.getByRole("treeitem", { name: "Leaf" })
    const projects = screen.getByRole("treeitem", { name: "Projects" })
    const parent = screen.getByRole("treeitem", { name: "Parent" })

    fireEvent.click(leaf)
    fireEvent.click(projects, { ctrlKey: true })
    expect(leaf.getAttribute("aria-selected")).toBe("true")
    expect(projects.getAttribute("aria-selected")).toBe("true")
    expect(onSelect).toHaveBeenCalledTimes(1)

    fireEvent.click(parent, { shiftKey: true })
    expect(projects.getAttribute("aria-selected")).toBe("true")
    expect(parent.getAttribute("aria-selected")).toBe("true")
    expect(screen.getByRole("tree").getAttribute("aria-multiselectable")).toBe("true")
    expect(onSelect).toHaveBeenCalledTimes(1)
  })

  it("preserves expand/collapse-all state after remounting", () => {
    const props = { items, selectedId: null, onSelect: vi.fn() }
    const tree = render(<SidebarTree {...props} />)
    act(() => useViewStateStore.getState().setTreeExpanded(items, false))
    tree.unmount()
    render(<SidebarTree {...props} />)
    expect(screen.getAllByRole("treeitem")).toHaveLength(2)
    act(() => useViewStateStore.getState().setTreeExpanded(items, true))
    expect(screen.getAllByRole("treeitem")).toHaveLength(4)
  })
})
