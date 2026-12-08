// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { Feather } from "lucide-react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import i18n from "@/lib/i18n"
import { moduleHost } from "@/lib/modules/host"
import type { TreeItem } from "@/lib/storage"
import type { PanelRenderProps } from "../panel-registry"
import { FilesPanel } from "./files-panel"
import { normalizeSectionOrder, usePanelSectionsStore } from "./panel-sections-store"

const tree: TreeItem[] = [{ id: "n1", name: "Note", path: "Note.md", type: "file" }]

function props(): PanelRenderProps {
  return {
    treeItems: tree,
    selectedId: null,
    vault: "/vault",
    onSelect: vi.fn(),
    onOpenVault: vi.fn(),
    favorites: new Set<string>(),
    favoritesEnabled: true,
    creativeEnabled: true,
  } as unknown as PanelRenderProps
}

const TEST_PLUGIN_ID = "amby.test-files-view"
const FEATHER = "Открыть творческую мастерскую"
const workshopIn = (root: HTMLElement) => root.querySelector('[data-help-target="workshop"]')

describe("FilesPanel contributed views and legacy layout migration", () => {
  let viewVisible = true
  const listeners = new Set<() => void>()
  const setViewVisible = (next: boolean) => {
    viewVisible = next
    for (const listener of listeners) listener()
  }

  beforeEach(async () => {
    await i18n.changeLanguage("ru")
    localStorage.clear()
    viewVisible = true
    listeners.clear()
    usePanelSectionsStore.setState({ view: "tree", settingsOpen: false, hidden: [] })
    i18n.addResourceBundle("ru", TEST_PLUGIN_ID, {
      sectionTitle: "Мастерская",
      openLabel: FEATHER,
    })
    moduleHost.panels.registerFilesView(
      {
        id: "workshop",
        titleKey: `${TEST_PLUGIN_ID}:sectionTitle`,
        openLabelKey: `${TEST_PLUGIN_ID}:openLabel`,
        icon: Feather,
        isVisible: () => viewVisible,
        subscribe: (listener) => {
          listeners.add(listener)
          return () => listeners.delete(listener)
        },
        render: () => <div data-help-target="workshop" className="flex-1" />,
      },
      TEST_PLUGIN_ID,
    )
  })

  afterEach(() => {
    cleanup()
    moduleHost.panels.unregisterAllForModule(TEST_PLUGIN_ID)
    i18n.removeResourceBundle("ru", TEST_PLUGIN_ID)
  })

  it("never lists a contributed view inside the tree section order", () => {
    for (const visible of [true, false]) {
      setViewVisible(visible)
      const { container, unmount } = render(<FilesPanel {...props()} />)
      expect(workshopIn(container)).toBeNull()
      unmount()
    }
  })

  it("ignores a workshop section in a layout stored earlier, and does not crash", async () => {
    localStorage.setItem(
      "amby:files-panel-layout",
      JSON.stringify({
        order: ["favorites", "files", "workshop"],
        hidden: ["workshop"],
        createButton: true,
        view: "tree",
      }),
    )
    vi.resetModules()
    const fresh = await import("./panel-sections-store")
    expect(fresh.usePanelSectionsStore.getState().order).toEqual(["favorites", "files"])
    expect(fresh.usePanelSectionsStore.getState().hidden).toEqual([])
    expect(normalizeSectionOrder(["workshop"])).toEqual(["favorites", "files"])
    const { container } = render(<FilesPanel {...props()} />)
    expect(workshopIn(container)).toBeNull()
  })

  it("swaps the contributed view button for the files button when active and back", () => {
    const { container } = render(<FilesPanel {...props()} />)
    fireEvent.click(screen.getByRole("button", { name: FEATHER }))
    expect(usePanelSectionsStore.getState().view).toBe("workshop")
    expect(workshopIn(container)).not.toBeNull()
    expect(screen.queryByRole("button", { name: FEATHER })).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Показать файлы" }))
    expect(usePanelSectionsStore.getState().view).toBe("tree")
    expect(workshopIn(container)).toBeNull()
  })

  it("falls back to tree view when the contributed view hides itself", () => {
    setViewVisible(false)
    usePanelSectionsStore.setState({ view: "workshop" })
    const { container } = render(<FilesPanel {...props()} />)
    expect(screen.queryByRole("button", { name: FEATHER })).toBeNull()
    expect(workshopIn(container)).toBeNull()
    expect(container.querySelector('[role="tree"]')).not.toBeNull()
  })

  it("shows only the tree when no plugin files view is registered", () => {
    moduleHost.panels.unregisterAllForModule(TEST_PLUGIN_ID)
    usePanelSectionsStore.setState({ view: "workshop" })
    const { container } = render(
      <FilesPanel {...({ ...props(), creativeEnabled: false } as PanelRenderProps)} />,
    )
    expect(screen.queryByRole("button", { name: FEATHER })).toBeNull()
    expect(screen.queryByRole("button", { name: "Показать файлы" })).toBeNull()
    expect(workshopIn(container)).toBeNull()
    expect(container.querySelector('[role="tree"]')).not.toBeNull()
  })
})
