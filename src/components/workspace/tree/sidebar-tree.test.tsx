// @vitest-environment happy-dom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import i18n from "@/lib/i18n"
import { SidebarTree } from "./sidebar-tree"
import { useViewStateStore } from "../use-view-state-store"
import { useSettingsStore } from "../use-settings-store"
import { DEFAULT_PREFS } from "../app-config"
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from "@/components/ui/context-menu"

const mockedVirtualizer = vi.hoisted(() => {
  const state = {
    count: 0,
    options: null as null | { getScrollElement: () => Element | null; scrollMargin?: number },
  }
  const virtualizer = {
    getTotalSize: () => state.count * 29,
    getVirtualItems: () =>
      Array.from({ length: state.count }, (_, index) => ({
        key: index,
        index,
        // Like the real virtualizer, starts include the scroll margin.
        start: index * 29 + (state.options?.scrollMargin ?? 0),
      })),
    measureElement: () => {},
    scrollToIndex: () => {},
  }
  return { state, virtualizer }
})

vi.mock("@tanstack/react-virtual", () => ({
  // Stand-ins for the size readers the tree wraps: a box here has no layout, so a row reads 0.
  measureElement: () => 0,
  observeElementRect: () => undefined,
  useVirtualizer: (options: {
    count: number
    getScrollElement: () => Element | null
    scrollMargin?: number
  }) => {
    mockedVirtualizer.state.count = options.count
    mockedVirtualizer.state.options = options
    return mockedVirtualizer.virtualizer
  },
}))

afterEach(() => {
  cleanup()
  useViewStateStore.setState({ closedTreeIds: new Set() })
})

describe("SidebarTree folder click (TREE-02)", () => {
  const child = { id: "c", path: "/vault/F/c.md", name: "c", type: "file" as const }
  const folder = {
    id: "f",
    path: "/vault/F",
    name: "F",
    type: "folder" as const,
    children: [child],
  }
  const bundle = {
    id: "b",
    path: "/vault/B/B.md",
    name: "B",
    type: "file" as const,
    children: [{ id: "bc", path: "/vault/B/bc.md", name: "bc", type: "file" as const }],
  }
  const setToggle = (on: boolean) =>
    useSettingsStore.setState({
      prefs: { ...DEFAULT_PREFS, files: { ...DEFAULT_PREFS.files, folderClickToggles: on } },
    })
  const row = (c: HTMLElement, id: string) =>
    c.querySelector(`[data-tree-item-id="${id}"]`) as HTMLElement
  afterEach(() => setToggle(false))

  it("by default a click on a folder opens it and does not toggle", () => {
    const onSelect = vi.fn()
    const { container } = render(
      <SidebarTree items={[folder]} selectedId={null} onSelect={onSelect} />,
    )
    fireEvent.click(row(container, "f"))
    expect(onSelect).toHaveBeenCalledWith("f")
    expect(row(container, "f").getAttribute("aria-expanded")).toBe("true")
  })

  it("when on, a click toggles aria-expanded and opens nothing", () => {
    setToggle(true)
    const onSelect = vi.fn()
    const { container } = render(
      <SidebarTree items={[folder]} selectedId={null} onSelect={onSelect} />,
    )
    fireEvent.click(row(container, "f"))
    expect(onSelect).not.toHaveBeenCalled()
    expect(row(container, "f").getAttribute("aria-expanded")).toBe("false")
    fireEvent.click(row(container, "f"))
    expect(row(container, "f").getAttribute("aria-expanded")).toBe("true")
  })

  it("when on, Enter toggles the folder and Cmd-click only selects", () => {
    setToggle(true)
    const onSelect = vi.fn()
    const { container } = render(
      <SidebarTree items={[folder]} selectedId={null} onSelect={onSelect} />,
    )
    fireEvent.click(row(container, "f"), { metaKey: true })
    expect(row(container, "f").getAttribute("aria-expanded")).toBe("true")
    fireEvent.keyDown(row(container, "f"), { key: "Enter" })
    expect(row(container, "f").getAttribute("aria-expanded")).toBe("false")
    expect(onSelect).not.toHaveBeenCalled()
  })

  it("when on, a note with its own folder still opens as a note", () => {
    setToggle(true)
    const onSelect = vi.fn()
    const { container } = render(
      <SidebarTree items={[bundle]} selectedId={null} onSelect={onSelect} />,
    )
    fireEvent.click(row(container, "b"))
    expect(onSelect).toHaveBeenCalledWith("b")
  })

  it.each([[], undefined])(
    "when on, an empty or JSON-only folder opens nothing (%s)",
    (children) => {
      setToggle(true)
      const onSelect = vi.fn()
      const { container } = render(
        <SidebarTree items={[{ ...folder, children }]} selectedId={null} onSelect={onSelect} />,
      )
      fireEvent.click(row(container, "f"))
      fireEvent.keyDown(row(container, "f"), { key: "Enter" })
      fireEvent.keyDown(row(container, "f"), { key: " " })
      expect(onSelect).not.toHaveBeenCalled()
    },
  )

  it("when on, Space toggles and Shift-click only selects a range", () => {
    setToggle(true)
    const onSelect = vi.fn()
    const other = { ...folder, id: "other", path: "/vault/Other", name: "Other" }
    const { container } = render(
      <SidebarTree items={[folder, other]} selectedId={null} onSelect={onSelect} />,
    )
    fireEvent.click(row(container, "f"), { metaKey: true })
    fireEvent.click(row(container, "other"), { shiftKey: true })
    expect(row(container, "other").getAttribute("aria-expanded")).toBe("true")
    expect(row(container, "f").getAttribute("aria-selected")).toBe("true")
    expect(row(container, "other").getAttribute("aria-selected")).toBe("true")
    fireEvent.keyDown(row(container, "other"), { key: " " })
    expect(row(container, "other").getAttribute("aria-expanded")).toBe("false")
    expect(onSelect).not.toHaveBeenCalled()
  })

  it("when on, the context menu still opens the folder in a tab", async () => {
    setToggle(true)
    const onSelect = vi.fn()
    const onOpenInNewTab = vi.fn()
    const { container } = render(
      <SidebarTree
        items={[folder]}
        selectedId={null}
        onSelect={onSelect}
        onOpenInNewTab={onOpenInNewTab}
      />,
    )
    fireEvent.contextMenu(row(container, "f"))
    fireEvent.click(await screen.findByText("Открыть в новой вкладке"))
    expect(onOpenInNewTab).toHaveBeenCalledWith("f")
    expect(onSelect).not.toHaveBeenCalled()
  })
})

describe("SidebarTree rename trigger", () => {
  it.each([
    ["note", { id: "note-1", path: "/vault/Note.md", name: "Note", type: "file" as const }],
    [
      "folder",
      {
        id: "folder-1",
        path: "/vault/Folder",
        name: "Folder",
        type: "folder" as const,
        children: [],
      },
    ],
  ])("does not start renaming a %s on double click", async (_, item) => {
    const onRename = vi.fn()
    const { container } = render(
      <SidebarTree items={[item]} selectedId={item.id} onSelect={() => {}} onRename={onRename} />,
    )

    fireEvent.doubleClick(
      container.querySelector(`[data-tree-item-id="${item.id}"]`) as HTMLElement,
    )
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    expect(container.querySelector("input")).toBeNull()
    expect(onRename).not.toHaveBeenCalled()
  })

  it("keeps root and leaf icons on the compact tree grid", () => {
    const child = {
      id: "child",
      path: "/vault/Bundle/Child.md",
      name: "Child",
      type: "file" as const,
    }
    const bundle = {
      id: "bundle",
      path: "/vault/Bundle/Bundle.md",
      name: "Bundle",
      type: "file" as const,
      children: [child],
    }
    const leaf = {
      id: "leaf",
      path: "/vault/Leaf.md",
      name: "Leaf",
      type: "file" as const,
    }
    const { container } = render(
      <SidebarTree items={[bundle, leaf]} selectedId={null} onSelect={() => {}} />,
    )

    const expandableRow = container.querySelector('[data-tree-item-id="bundle"]')?.parentElement
    const leafRow = container.querySelector('[data-tree-item-id="leaf"]') as HTMLElement
    expect(expandableRow?.style.paddingLeft).toBe("14px")
    expect(leafRow.style.paddingLeft).toBe("14px")
  })

  it("keeps nested rows on the icon grid without reserving a hidden chevron", () => {
    const child = {
      id: "child",
      path: "/vault/Folder/Child.md",
      name: "Child",
      type: "file" as const,
    }
    const folder = {
      id: "folder",
      path: "/vault/Folder",
      name: "Folder",
      type: "folder" as const,
      children: [child],
    }
    const { container } = render(
      <SidebarTree items={[folder]} selectedId={null} onSelect={() => {}} />,
    )

    const childRow = container.querySelector('[data-tree-item-id="child"]') as HTMLElement
    expect(childRow.style.paddingLeft).toBe("36px")
  })

  it("shows type icons on the right and a file icon with a star for favorites", () => {
    const items = [
      { id: "note-1", path: "/vault/one.md", name: "one", type: "file" as const },
      { id: "note-2", path: "/vault/two.md", name: "two", type: "file" as const },
      { id: "folder-1", path: "/vault/Folder", name: "Folder", type: "folder" as const },
    ]
    const { container } = render(
      <SidebarTree
        items={items}
        selectedId={null}
        onSelect={() => {}}
        favorites={new Set(["note-2"])}
      />,
    )

    expect(container.querySelector('[data-tree-file-status="file"]')).not.toBeNull()
    expect(container.querySelector('[data-tree-file-status="favorite"]')).not.toBeNull()
    expect(container.querySelector('[data-tree-file-status="folder"]')).not.toBeNull()
  })

  it("keeps ordinary file icons visible without a folder hover affordance", () => {
    const item = { id: "note-1", path: "/vault/one.md", name: "one", type: "file" as const }
    const { container } = render(
      <SidebarTree items={[item]} selectedId={null} onSelect={() => {}} />,
    )

    expect(
      container.querySelector('[data-tree-item-id="note-1"] .amby-tree-main-icon'),
    ).not.toBeNull()
    expect(
      container.querySelector('[data-tree-item-id="note-1"] .amby-tree-folder-icon'),
    ).toBeNull()
  })

  it("toggles a file favorite from its right-side status icon", () => {
    const onSelect = vi.fn()
    const onToggleFavorite = vi.fn()
    const item = { id: "note-1", path: "/vault/one.md", name: "one", type: "file" as const }
    const { container } = render(
      <SidebarTree
        items={[item]}
        selectedId={null}
        onSelect={onSelect}
        favorites={new Set()}
        onToggleFavorite={onToggleFavorite}
      />,
    )

    fireEvent.click(container.querySelector('[data-tree-file-status="file"]') as HTMLElement)

    expect(onToggleFavorite).toHaveBeenCalledWith(item.id)
    expect(onSelect).not.toHaveBeenCalled()
  })

  it("opens the new item's name input and selects the tree item", async () => {
    const item = {
      id: "note-1",
      path: "/vault/Без названия.md",
      name: "Без названия",
      type: "file" as const,
      icon: "file",
    }

    const { container } = render(
      <SidebarTree
        items={[item]}
        selectedId={item.id}
        triggerRenameId={item.id}
        onSelect={() => {}}
      />,
    )
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    const input = container.querySelector("input")
    expect(input).not.toBeNull()
    expect((input as HTMLInputElement).value).toBe(item.name)
    expect(document.activeElement).toBe(input)
    expect((input as HTMLInputElement).selectionStart).toBe(0)
    expect((input as HTMLInputElement).selectionEnd).toBe(item.name.length)
    expect(container.querySelector(`[data-tree-selected="true"]`)).not.toBeNull()
  })

  it("resolves a path trigger when the backend has not returned the note id yet", async () => {
    const item = {
      id: "note-1",
      path: "/vault/Без названия.md",
      name: "Без названия",
      type: "file" as const,
      icon: "file",
    }

    const { container } = render(
      <SidebarTree
        items={[item]}
        selectedId={null}
        triggerRenameId={item.path}
        onSelect={() => {}}
      />,
    )
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    expect(container.querySelector("input")).not.toBeNull()
    expect(container.querySelector(`[data-tree-selected="true"]`)).not.toBeNull()
  })

  it("waits for a path-triggered item to appear after a delayed tree refresh", async () => {
    const item = {
      id: "note-1",
      path: "/vault/Без названия.md",
      name: "Без названия",
      type: "file" as const,
      icon: "file",
    }

    const view = render(
      <SidebarTree items={[]} selectedId={null} triggerRenameId={item.path} onSelect={() => {}} />,
    )
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(view.container.querySelector("input")).toBeNull()

    view.rerender(
      <SidebarTree
        items={[item]}
        selectedId={null}
        triggerRenameId={item.path}
        onSelect={() => {}}
      />,
    )
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(view.container.querySelector("input")).not.toBeNull()
  })

  it("focuses rename for a note created inside another note", async () => {
    const child = {
      id: "child-note",
      path: "/vault/Parent/Child.md",
      name: "Child",
      type: "file" as const,
      icon: "file",
    }
    const parent = {
      id: "parent-note",
      path: "/vault/Parent/Parent.md",
      name: "Parent",
      type: "file" as const,
      icon: "file",
      children: [child],
    }
    const { container } = render(
      <SidebarTree
        items={[parent]}
        selectedId={parent.id}
        triggerRenameId={child.id}
        onSelect={() => {}}
      />,
    )
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    const input = container.querySelector("input")
    expect(input).not.toBeNull()
    expect(document.activeElement).toBe(input)
    expect((input as HTMLInputElement).selectionStart).toBe(0)
    expect((input as HTMLInputElement).selectionEnd).toBe(child.name.length)
  })

  it("starts context-menu creation after the menu has closed", async () => {
    const item = {
      id: "note-1",
      path: "/vault/Parent.md",
      name: "Parent",
      type: "file" as const,
      icon: "file",
    }
    const onNewFile = vi.fn()
    const { container } = render(
      <SidebarTree items={[item]} selectedId={item.id} onSelect={() => {}} onNewFile={onNewFile} />,
    )
    const row = container.querySelector('[data-tree-item-id="note-1"]')
    expect(row).not.toBeNull()

    fireEvent.contextMenu(row as HTMLElement)
    const nestTrigger = await screen.findByText("Вложить")
    fireEvent.click(nestTrigger)
    const createItem = await screen.findByText("Новая заметка")
    fireEvent.click(createItem)

    expect(onNewFile).not.toHaveBeenCalled()
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 100))
    })
    expect(onNewFile).toHaveBeenCalledWith(item.id)
  })

  it("uses a star icon for the favorites action in the context menu", async () => {
    const item = {
      id: "note-1",
      path: "/vault/Note.md",
      name: "Note",
      type: "file" as const,
    }
    const { container } = render(
      <SidebarTree
        items={[item]}
        selectedId={item.id}
        onSelect={() => {}}
        favorites={new Set([item.id])}
        onToggleFavorite={() => {}}
      />,
    )

    fireEvent.contextMenu(container.querySelector('[data-tree-item-id="note-1"]') as HTMLElement)
    const favoriteAction = await screen.findByText("Убрать из избранного")
    const menuItem = favoriteAction.closest('[data-slot="context-menu-item"]')
    const star = menuItem?.querySelector(".lucide-star")

    expect(star).not.toBeNull()
    expect(star?.classList.contains("text-accent")).toBe(true)
    expect(star?.classList.contains("fill-current")).toBe(true)
    expect(menuItem?.querySelector(".lucide-bookmark")).toBeNull()
  })

  it("shows bulk actions for a multi-selection and deletes all selected items", async () => {
    const items = [
      { id: "note-1", path: "/vault/one.md", name: "one", type: "file" as const },
      { id: "note-2", path: "/vault/two.md", name: "two", type: "file" as const },
    ]
    const onDeleteMany = vi.fn()
    const { container } = render(
      <SidebarTree
        items={items}
        selectedId={items[0].id}
        onSelect={() => {}}
        onDeleteMany={onDeleteMany}
      />,
    )

    fireEvent.click(container.querySelector('[data-tree-item-id="note-2"]') as HTMLElement, {
      ctrlKey: true,
    })
    fireEvent.contextMenu(container.querySelector('[data-tree-item-id="note-1"]') as HTMLElement)

    expect(await screen.findByText("Выбрано: 2")).toBeTruthy()
    fireEvent.click(await screen.findByText("Удалить выбранные (2)"))

    expect(onDeleteMany).toHaveBeenCalledWith(["note-1", "note-2"])
  })

  it.each([
    ["note", { id: "note-1", path: "/vault/Parent.md", name: "Parent", type: "file" as const }],
    [
      "folder",
      {
        id: "folder-1",
        path: "/vault/Projects",
        name: "Projects",
        type: "folder" as const,
        children: [],
      },
    ],
  ])(
    "keeps a tree item's %s context menu working inside the panel context menu",
    async (_, item) => {
      const onNewFile = vi.fn()
      const { container } = render(
        <ContextMenu>
          <ContextMenuTrigger asChild>
            <div>
              <SidebarTree
                items={[item]}
                selectedId={item.id}
                onSelect={() => {}}
                onNewFile={onNewFile}
              />
            </div>
          </ContextMenuTrigger>
          <ContextMenuContent>
            <ContextMenuItem>Root action</ContextMenuItem>
          </ContextMenuContent>
        </ContextMenu>,
      )

      fireEvent.contextMenu(
        container.querySelector(`[data-tree-item-id="${item.id}"]`) as HTMLElement,
      )
      fireEvent.click(await screen.findByText("Вложить"))
      fireEvent.click(await screen.findByText("Новая заметка"))

      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 100))
      })
      expect(onNewFile).toHaveBeenCalledWith(item.id)
      expect(screen.queryByText("Root action")).toBeNull()
    },
  )

  it("shows Convert to note only for folders and invokes onConvertFolderToNote", async () => {
    const folder = {
      id: "folder-1",
      path: "/vault/Projects",
      name: "Projects",
      type: "folder" as const,
      children: [],
    }
    const note = {
      id: "note-1",
      path: "/vault/Note.md",
      name: "Note",
      type: "file" as const,
    }
    const onConvertFolderToNote = vi.fn()
    const { container } = render(
      <SidebarTree
        items={[folder, note]}
        selectedId={folder.id}
        onSelect={() => {}}
        onConvertFolderToNote={onConvertFolderToNote}
      />,
    )

    fireEvent.contextMenu(container.querySelector('[data-tree-item-id="note-1"]') as HTMLElement)
    await screen.findByText("Вложить")
    expect(screen.queryByText("Преобразовать в заметку")).toBeNull()

    fireEvent.contextMenu(container.querySelector('[data-tree-item-id="folder-1"]') as HTMLElement)
    fireEvent.click(await screen.findByText("Преобразовать в заметку"))
    expect(onConvertFolderToNote).toHaveBeenCalledWith("folder-1")
  })

  it("does not scroll back to a previously selected note when collapsing another folder", () => {
    const scrollSpy = vi.spyOn(mockedVirtualizer.virtualizer, "scrollToIndex")
    const topFolder = {
      id: "folder-top",
      path: "/vault/Top",
      name: "Top",
      type: "folder" as const,
      children: [{ id: "top-child", path: "/vault/Top/a.md", name: "a", type: "file" as const }],
    }
    const bottomNote = {
      id: "note-bottom",
      path: "/vault/Bottom.md",
      name: "Bottom",
      type: "file" as const,
    }
    const { container } = render(
      <SidebarTree
        items={[topFolder, bottomNote]}
        selectedId={bottomNote.id}
        onSelect={() => {}}
      />,
    )
    scrollSpy.mockClear()

    const toggle = container
      .querySelector('[data-tree-item-id="folder-top"]')
      ?.parentElement?.querySelector(".amby-tree-folder-toggle") as HTMLButtonElement | null
    expect(toggle).not.toBeNull()
    fireEvent.click(toggle!)

    expect(scrollSpy).not.toHaveBeenCalled()
    scrollSpy.mockRestore()
  })

  it("opens a tree item in a new tab on middle click", () => {
    const onSelect = vi.fn()
    const onOpenInNewTab = vi.fn()
    const note = { id: "note-1", path: "/vault/Note.md", name: "Note", type: "file" as const }
    const { container } = render(
      <SidebarTree
        items={[note]}
        selectedId={null}
        onSelect={onSelect}
        onOpenInNewTab={onOpenInNewTab}
      />,
    )
    const row = container.querySelector('[data-tree-item-id="note-1"]') as HTMLElement
    const mouseDown = new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 1 })
    row.dispatchEvent(mouseDown)
    expect(mouseDown.defaultPrevented).toBe(true)

    fireEvent(row, new MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 1 }))
    expect(onOpenInNewTab).toHaveBeenCalledWith("note-1")
    expect(onSelect).not.toHaveBeenCalled()
  })

  it("applies --tree-branch-color to root branches and their children when rainbowTree is enabled", () => {
    useSettingsStore.setState({
      prefs: { ...DEFAULT_PREFS, rainbowTree: true },
    })
    try {
      const folderA = {
        id: "folder-a",
        path: "/vault/A",
        name: "A",
        type: "folder" as const,
        children: [{ id: "child-a", path: "/vault/A/c.md", name: "c", type: "file" as const }],
      }
      const folderB = {
        id: "folder-b",
        path: "/vault/B",
        name: "B",
        type: "folder" as const,
      }
      const { container } = render(
        <SidebarTree items={[folderA, folderB]} selectedId={null} onSelect={() => {}} />,
      )
      const rows = Array.from(container.querySelectorAll<HTMLElement>(".amby-tree-virtual-row"))
      expect(rows).toHaveLength(3)
      expect(rows[0].dataset.treeBranch).toBe("0")
      expect(rows[0].style.getPropertyValue("--tree-branch-color")).toContain(
        "var(--color-tree-gradient-start)",
      )
      expect(rows[1].dataset.treeBranch).toBe("0")
      expect(rows[1].style.getPropertyValue("--tree-branch-color")).toContain(
        "var(--color-tree-gradient-start)",
      )
      expect(rows[2].dataset.treeBranch).toBe("1")
      expect(rows[2].style.getPropertyValue("--tree-branch-color")).toContain(
        "var(--color-tree-gradient-end)",
      )
    } finally {
      useSettingsStore.setState({ prefs: DEFAULT_PREFS })
    }
  })

  it("elevates the editing virtual row stacking context so RenameHint paints above following rows", async () => {
    const first = { id: "note-1", path: "/vault/One.md", name: "One", type: "file" as const }
    const second = { id: "note-2", path: "/vault/Two.md", name: "Two", type: "file" as const }
    const { container } = render(
      <SidebarTree
        items={[first, second]}
        selectedId={first.id}
        triggerRenameId={first.id}
        onSelect={() => {}}
      />,
    )
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    const rows = Array.from(container.querySelectorAll<HTMLElement>(".amby-tree-virtual-row"))
    expect(rows[0].style.zIndex).toBe("30")
    expect(rows[1].style.zIndex).toBe("")
  })
})

describe("SidebarTree inside a shared scroller", () => {
  const items = [
    { id: "a", path: "/vault/a.md", name: "a", type: "file" as const },
    { id: "b", path: "/vault/b.md", name: "b", type: "file" as const },
  ]

  it("scrolls in its own box when no scroller is given", () => {
    const { container } = render(<SidebarTree items={items} selectedId={null} onSelect={vi.fn()} />)
    const tree = container.querySelector('[role="tree"]') as HTMLElement
    expect(tree.className).toContain("overflow-y-auto")
    expect(mockedVirtualizer.state.options?.getScrollElement()).toBe(tree)
  })

  it("uses the given scroller, adds no scroll box and offsets the rows by the margin", () => {
    const scroller = document.createElement("div")
    document.body.appendChild(scroller)
    // A shown scroller has a height; layout does not exist here.
    Object.defineProperty(scroller, "clientHeight", { value: 300 })
    const rect = (top: number) => ({ top }) as DOMRect
    const spy = vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
      this: Element,
    ) {
      // The tree starts 100px below the top of the scroller's content.
      return rect(this === scroller ? 0 : 100)
    })
    const { container } = render(
      <SidebarTree items={items} selectedId={null} onSelect={vi.fn()} scrollElement={scroller} />,
    )
    spy.mockRestore()
    const tree = container.querySelector('[role="tree"]') as HTMLElement
    expect(tree.className).not.toContain("overflow-y-auto")
    expect(container.querySelector(".amby-tree-scrollbar")).toBeNull()
    expect(mockedVirtualizer.state.options?.getScrollElement()).toBe(scroller)
    expect(mockedVirtualizer.state.options?.scrollMargin).toBe(100)
    // The first row stands at the tree's own top: the margin is not added twice.
    const first = container.querySelector(".amby-tree-virtual-row") as HTMLElement
    expect(first.style.transform).toBe("translateY(0px)")
    scroller.remove()
  })

  it("keeps its margin while the scroller is hidden and reads no offset from it", () => {
    const scroller = document.createElement("div")
    document.body.appendChild(scroller)
    // A hidden scroller has no height and every rectangle in it is 0.
    Object.defineProperty(scroller, "clientHeight", { value: 0 })
    const spy = vi
      .spyOn(Element.prototype, "getBoundingClientRect")
      .mockImplementation(() => ({ top: 0 }) as DOMRect)
    render(
      <SidebarTree items={items} selectedId={null} onSelect={vi.fn()} scrollElement={scroller} />,
    )
    spy.mockRestore()
    expect(mockedVirtualizer.state.options?.scrollMargin).toBe(0)
    // Rows never report a height of 0 to the virtualizer: they keep the one they had.
    const options = mockedVirtualizer.state.options as unknown as {
      measureElement: (el: Element, entry: undefined, instance: unknown) => number
    }
    const row = document.createElement("div")
    const instance = {
      indexFromElement: () => 0,
      itemSizeCache: new Map([["a", 31]]),
      options: { getItemKey: () => "a", estimateSize: () => 29, horizontal: false },
    }
    expect(options.measureElement(row, undefined, instance)).toBe(31)
    scroller.remove()
  })

  it("waits without a scroll box while the scroller is not mounted yet", () => {
    const { container } = render(
      <SidebarTree items={items} selectedId={null} onSelect={vi.fn()} scrollElement={null} />,
    )
    const tree = container.querySelector('[role="tree"]') as HTMLElement
    expect(tree.className).not.toContain("overflow-y-auto")
    expect(mockedVirtualizer.state.options?.scrollMargin).toBe(0)
  })
})

describe("SidebarTree behavior guards (tooltip, selection, context menu)", () => {
  const tree = [
    {
      id: "root-folder",
      path: "/vault/Root",
      name: "Root",
      type: "folder" as const,
      children: [
        {
          id: "nested-folder",
          path: "/vault/Root/Nested",
          name: "Nested",
          type: "folder" as const,
          children: [
            { id: "n1", path: "/vault/Root/Nested/n1.md", name: "n1.md", type: "file" as const },
            { id: "n2", path: "/vault/Root/Nested/n2.md", name: "n2.md", type: "file" as const },
          ],
        },
        { id: "n3", path: "/vault/Root/n3.md", name: "n3.md", type: "file" as const },
      ],
    },
    { id: "empty-folder", path: "/vault/Empty", name: "Empty", type: "folder" as const },
    { id: "leaf", path: "/vault/leaf.md", name: "leaf.md", type: "file" as const },
  ]

  it("measures a name on hover and clears the tooltip after the row widens", () => {
    const { getByText } = render(<SidebarTree items={tree} selectedId={null} onSelect={vi.fn()} />)
    const label = getByText("Root")
    let width = 32
    Object.defineProperties(label, {
      clientWidth: { get: () => width },
      scrollWidth: { value: 100 },
    })
    expect(label.dataset.ambyTooltip).toBeUndefined()
    fireEvent.pointerOver(label)
    expect(label.dataset.ambyTooltip).toContain("Root\n")
    expect(label.dataset.ambyTooltip).toContain("3")
    expect(label.dataset.tooltipSide).toBe("right")
    fireEvent.pointerOut(label)
    width = 120
    fireEvent.pointerOver(label)
    expect(label.dataset.ambyTooltip).toBeUndefined()
    expect(label.dataset.tooltipSide).toBeUndefined()
  })

  it("renders folder contents tooltip counts including nested folders", () => {
    const { container } = render(<SidebarTree items={tree} selectedId={null} onSelect={vi.fn()} />)
    const rootRow = container
      .querySelector('[data-tree-item-id="root-folder"]')
      ?.closest(".amby-tree-row") as HTMLElement
    const nestedRow = container
      .querySelector('[data-tree-item-id="nested-folder"]')
      ?.closest(".amby-tree-row") as HTMLElement
    const emptyWrapper = container
      .querySelector('[data-tree-item-id="empty-folder"]')
      ?.closest("[data-drag-target]") as HTMLElement

    // Root has 3 notes (n1, n2, n3) and 1 nested folder; Nested has 2 notes and 0 folders.
    expect(rootRow.getAttribute("title")).toContain("3")
    expect(rootRow.getAttribute("title")).toContain("1")
    expect(nestedRow.getAttribute("title")).toContain("2")
    expect(nestedRow.getAttribute("title")).toContain("0")
    expect(emptyWrapper.getAttribute("title")).toContain("0")
  })

  it("updates single and multi-selection highlighting accurately", () => {
    const { container, rerender } = render(
      <SidebarTree items={tree} selectedId="n1" onSelect={vi.fn()} />,
    )
    const item = (id: string) =>
      container.querySelector(`[data-tree-item-id="${id}"]`) as HTMLElement

    expect(item("n1").getAttribute("aria-selected")).toBe("true")
    expect(item("n1").getAttribute("data-tree-selected")).toBe("true")
    expect(item("n2").getAttribute("aria-selected")).toBe("false")
    expect(item("n2").getAttribute("data-tree-selected")).toBeNull()

    // Additive multi-selection via meta-click keeps both highlighted.
    fireEvent.click(item("n2"), { metaKey: true })
    expect(item("n1").getAttribute("aria-selected")).toBe("true")
    expect(item("n2").getAttribute("aria-selected")).toBe("true")

    // External selectedId change resets to the newly selected single item.
    rerender(<SidebarTree items={tree} selectedId="leaf" onSelect={vi.fn()} />)
    expect(item("n1").getAttribute("aria-selected")).toBe("false")
    expect(item("n2").getAttribute("aria-selected")).toBe("false")
    expect(item("leaf").getAttribute("aria-selected")).toBe("true")
  })

  it("opens the context menu per row", async () => {
    const onOpenInNewTab = vi.fn()
    const { container } = render(
      <SidebarTree
        items={tree}
        selectedId={null}
        onSelect={vi.fn()}
        onOpenInNewTab={onOpenInNewTab}
      />,
    )
    const leaf = container.querySelector('[data-tree-item-id="leaf"]') as HTMLElement
    fireEvent.contextMenu(leaf)
    const openItem = await screen.findByText(i18n.t("tree.openInNewTab"))
    fireEvent.click(openItem)
    expect(onOpenInNewTab).toHaveBeenCalledWith("leaf")
  })
})
