// @vitest-environment happy-dom

import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import i18n from "@/lib/i18n"
import { moduleHost } from "@/lib/modules/host"
import type { TreeItem } from "@/lib/storage"
import type { PanelRenderProps } from "../panel-registry"
import { showWorkshopSection } from "../creative/creative-nav-store"
import {
  useWorkshopPlacementStore,
  WORKSHOP_PLACEMENT_KEY,
} from "../creative/creative-placement-store"
import type { PanelDef } from "../panel-registry"

const config = vi.hoisted(() => ({ saved: {} as Record<string, unknown> }))
vi.mock("../app-config", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../app-config")>()),
  loadWorkspaceConfig: async () => ({ moduleSettings: config.saved }),
  saveWorkspaceConfigPatch: async (patch: { moduleSettings: Record<string, unknown> }) => {
    config.saved = patch.moduleSettings
  },
}))

import { CreativeSettings } from "../creative/creative-settings"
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

const workshopIn = (root: HTMLElement) => root.querySelector('[data-help-target="workshop"]')
const FEATHER = "Открыть творческую мастерскую"
const registered = async (): Promise<PanelDef> => {
  await moduleHost.activateModule("amby.databases", "/vault")
  await moduleHost.activateModule("amby.creative", "/vault")
  return moduleHost.panels.getPanel("creativeTree")!
}

describe("where the workshop lives", () => {
  beforeEach(async () => {
    await i18n.changeLanguage("ru")
    localStorage.clear()
    config.saved = {}
    useWorkshopPlacementStore.setState({ placement: "button" })
    usePanelSectionsStore.setState({ view: "tree", settingsOpen: false, hidden: [] })
    await moduleHost.activateModule("amby.databases", "/vault")
    await moduleHost.activateModule("amby.creative", "/vault")
  })
  afterEach(async () => {
    cleanup()
    await moduleHost.deactivateModule("amby.creative")
  })

  it("is a button in the file panel for a person who never chose", async () => {
    vi.resetModules()
    const fresh = await import("../creative/creative-placement-store")
    expect(fresh.useWorkshopPlacementStore.getState().placement).toBe("button")
    expect(fresh.WORKSHOP_PLACEMENT_KEY).toBe(WORKSHOP_PLACEMENT_KEY)
  })

  it("reads a stored choice, and an unknown value as the default", async () => {
    localStorage.setItem(WORKSHOP_PLACEMENT_KEY, "dock")
    vi.resetModules()
    expect(
      (await import("../creative/creative-placement-store")).useWorkshopPlacementStore.getState()
        .placement,
    ).toBe("dock")
    localStorage.setItem(WORKSHOP_PLACEMENT_KEY, "tree")
    vi.resetModules()
    expect(
      (await import("../creative/creative-placement-store")).useWorkshopPlacementStore.getState()
        .placement,
    ).toBe("button")
  })

  it("follows a change made in the settings window through the storage event", () => {
    localStorage.setItem(WORKSHOP_PLACEMENT_KEY, "dock")
    act(() => {
      window.dispatchEvent(new StorageEvent("storage", { key: WORKSHOP_PLACEMENT_KEY }))
    })
    expect(useWorkshopPlacementStore.getState().placement).toBe("dock")
  })

  it("never lists the workshop as a section of the tree, in either place", () => {
    for (const placement of ["button", "dock"] as const) {
      useWorkshopPlacementStore.setState({ placement })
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

  it("button: swaps the feather for the files button in the workshop view and back", () => {
    const { container } = render(<FilesPanel {...props()} />)
    fireEvent.click(screen.getByRole("button", { name: FEATHER }))
    expect(usePanelSectionsStore.getState().view).toBe("workshop")
    expect(workshopIn(container)).not.toBeNull()
    expect(screen.queryByRole("button", { name: FEATHER })).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Показать файлы" }))
    expect(usePanelSectionsStore.getState().view).toBe("tree")
    expect(workshopIn(container)).toBeNull()
  })

  it("dock: the file panel has no feather button and never shows the workshop view", () => {
    useWorkshopPlacementStore.setState({ placement: "dock" })
    usePanelSectionsStore.setState({ view: "workshop" })
    const { container } = render(<FilesPanel {...props()} />)
    expect(screen.queryByRole("button", { name: FEATHER })).toBeNull()
    expect(workshopIn(container)).toBeNull()
    expect(container.querySelector('[role="tree"]')).not.toBeNull()
  })

  it("dock: the module's panel renders the workshop", async () => {
    const panel = await registered()
    expect(panel.id).toBe("creativeTree")
    expect(panel.kind).toBe("view")
    const { container } = render(<>{panel.render(props())}</>)
    expect(workshopIn(container)).not.toBeNull()
  })

  it("module off: no feather button in either placement, and a stored workshop view shows the tree", async () => {
    await moduleHost.deactivateModule("amby.creative")
    for (const placement of ["button", "dock"] as const) {
      useWorkshopPlacementStore.setState({ placement })
      usePanelSectionsStore.setState({ view: "workshop" })
      const { container, unmount } = render(
        <FilesPanel {...({ ...props(), creativeEnabled: false } as PanelRenderProps)} />,
      )
      expect(screen.queryByRole("button", { name: FEATHER })).toBeNull()
      expect(screen.queryByRole("button", { name: "Показать файлы" })).toBeNull()
      expect(workshopIn(container)).toBeNull()
      expect(container.querySelector('[role="tree"]')).not.toBeNull()
      unmount()
    }
  })

  it("the setting chooses between the two places and reaches the file panel", async () => {
    const { container } = render(
      <>
        <CreativeSettings />
        <FilesPanel {...props()} />
      </>,
    )
    const select = () => screen.getByRole("combobox", { name: "Где показывать Мастерскую" })
    expect(select().textContent).toContain("Кнопка в панели файлов")
    expect(screen.getByRole("button", { name: FEATHER })).not.toBeNull()
    fireEvent.click(select())
    fireEvent.click(screen.getByRole("option", { name: "Отдельная панель в доке" }))
    await waitFor(() => expect(screen.queryByRole("button", { name: FEATHER })).toBeNull())
    expect(localStorage.getItem(WORKSHOP_PLACEMENT_KEY)).toBe("dock")
    expect(workshopIn(container)).toBeNull()
  })

  it("reveals the workshop view of the file panel when it is a button", () => {
    const activate = vi.fn()
    usePanelSectionsStore.setState({ view: "favorites" })
    act(() => showWorkshopSection(activate))
    expect(activate).toHaveBeenCalledWith("files")
    expect(usePanelSectionsStore.getState().view).toBe("workshop")
  })

  it("reveals the dock panel when it is in the dock, leaving the file panel alone", () => {
    useWorkshopPlacementStore.setState({ placement: "dock" })
    const activate = vi.fn()
    act(() => showWorkshopSection(activate))
    expect(activate).toHaveBeenCalledWith("creativeTree")
    expect(usePanelSectionsStore.getState().view).toBe("tree")
  })
})
