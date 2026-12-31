// @vitest-environment happy-dom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { Feather } from "lucide-react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import i18n from "@/lib/i18n"
import type { TreeItem } from "@/lib/storage"
import { moduleHost } from "@/lib/modules/host"
import type { PanelRenderProps } from "../panel-registry"
import { usePanelSectionsStore } from "./panel-sections-store"
import { FilesPanel } from "./files-panel"

const note: TreeItem = { id: "n1", name: "Note", path: "Note.md", type: "file" }
const tree: TreeItem[] = [note]

function props(): PanelRenderProps {
  return {
    treeItems: tree,
    selectedId: null,
    vault: "/vault",
    onSelect: vi.fn(),
    onOpenVault: vi.fn(),
    favorites: new Set(["n1"]),
    favoritesEnabled: true,
    creativeEnabled: true,
  } as unknown as PanelRenderProps
}

const TEST_PLUGIN_ID = "amby.test-scroll-plugin"
const scrollers = (root: HTMLElement) => Array.from(root.querySelectorAll(".overflow-y-auto"))

describe("the file panel's tree view scrolls as one column", () => {
  beforeEach(() => {
    localStorage.clear()
    usePanelSectionsStore.setState({ view: "tree", settingsOpen: false, hidden: [] })
    moduleHost.panels.registerFilesView(
      {
        id: "workshop",
        titleKey: "filesPanel.sectionFiles",
        openLabelKey: "filesPanel.sectionFiles",
        icon: Feather,
        isVisible: () => true,
        render: () => <div data-help-target="workshop" className="flex-1" />,
      },
      TEST_PLUGIN_ID,
    )
  })
  afterEach(() => {
    cleanup()
    moduleHost.panels.unregisterAllForModule(TEST_PLUGIN_ID)
  })

  it("has one scroll container holding bookmarks and files", () => {
    const { container } = render(<FilesPanel {...props()} />)
    const found = scrollers(container)
    expect(found).toHaveLength(1)
    const column = found[0] as HTMLElement
    expect(column.querySelector('[data-help-target="favorites"]')).not.toBeNull()
    expect(column.querySelector('[role="tree"]')).not.toBeNull()
    expect(column.querySelector('[data-help-target="workshop"]')).toBeNull()
  })

  it("keeps the tree out of a scroll box of its own", () => {
    const { container } = render(<FilesPanel {...props()} />)
    const tree = container.querySelector('[role="tree"]') as HTMLElement
    expect(tree.className).not.toContain("overflow-y-auto")
    expect(tree.className).not.toContain("h-full")
  })

  it("does not cap or size the tree beside the contributed view", () => {
    const { container } = render(<FilesPanel {...props()} />)
    expect(container.querySelector("[data-sized]")).toBeNull()
    expect(container.innerHTML).not.toContain("max-height: 60%")
  })

  it("ignores a stored contributed view and keeps showing the tree", () => {
    act(() => {
      usePanelSectionsStore.setState({ view: "workshop" })
    })
    const { container } = render(<FilesPanel {...props()} />)
    expect(container.querySelector('[data-help-target="workshop"]')).toBeNull()
    expect(container.querySelector('[role="tree"]')).not.toBeNull()
  })

  it("opens the vault menu on the empty room below the last row", () => {
    const { container } = render(<FilesPanel {...props()} />)
    const room = container.querySelector('[data-testid="tree-empty-room"]') as HTMLElement
    expect(room).not.toBeNull()
    fireEvent.contextMenu(room)
    expect(screen.getAllByRole("menu")).toHaveLength(1)
    expect(screen.getByRole("menuitem", { name: i18n.t("filesPanel.newNote") })).toBeTruthy()
    expect(screen.getByRole("menuitem", { name: i18n.t("filesPanel.newFolder") })).toBeTruthy()
  })
})
