// @vitest-environment happy-dom

import { act, cleanup, render } from "@testing-library/react"
import { Feather } from "lucide-react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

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

  it("shows the contributed view alone with the room it fills", () => {
    act(() => {
      usePanelSectionsStore.setState({ view: "workshop" })
    })
    const { container } = render(<FilesPanel {...props()} />)
    const workshop = container.querySelectorAll('[data-help-target="workshop"]')
    expect(workshop).toHaveLength(1)
    expect((workshop[0] as HTMLElement).className).toContain("flex-1")
  })
})
