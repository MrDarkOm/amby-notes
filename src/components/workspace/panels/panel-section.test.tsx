// @vitest-environment happy-dom

import * as React from "react"
import { act, cleanup, fireEvent, render } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { PanelSectionHeading } from "./panel-section"
import { PanelSectionFrameContext, useStackDrag } from "./panel-section-frame"
import { PanelSideContext } from "./files-workspace-row"
import { PanelSettingsView } from "./panel-settings-view"
import {
  DEFAULT_SECTION_ORDER,
  moveInList,
  normalizeSectionOrder,
  usePanelSectionsStore,
  withVisibleOrder,
  type PanelSectionId,
} from "./panel-sections-store"

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({ t: (key: string) => key }),
}))

describe("PanelSectionHeading", () => {
  it("is a plain heading without a toggle", () => {
    const { container } = render(<PanelSectionHeading title="Files" />)
    expect(container.querySelector("button")).toBeNull()
    expect(container.textContent).toBe("Files")
  })

  it("folds and keeps its actions beside the toggle", () => {
    const onToggle = vi.fn()
    const onAction = vi.fn()
    const { getByRole } = render(
      <PanelSectionHeading
        title="Workshop"
        open
        onToggle={onToggle}
        actions={
          <button type="button" onClick={onAction}>
            Create
          </button>
        }
      />,
    )
    const toggle = getByRole("button", { name: "Workshop" })
    expect(toggle.getAttribute("aria-expanded")).toBe("true")
    fireEvent.click(toggle)
    expect(onToggle).toHaveBeenCalledTimes(1)
    fireEvent.click(getByRole("button", { name: "Create" }))
    expect(onAction).toHaveBeenCalledTimes(1)
    expect(onToggle).toHaveBeenCalledTimes(1)
  })
})

describe("the arrangement of the file panel's sections", () => {
  afterEach(async () => {
    cleanup()
    // A drag swallows the click that ends it until the next task.
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  beforeEach(() => {
    localStorage.clear()
    usePanelSectionsStore.setState({
      order: [...DEFAULT_SECTION_ORDER],
      hidden: [],
      createButton: true,
      workspace: undefined,
      settingsOpen: false,
      view: "tree",
    })
  })

  it("keeps every section once, a missing one in its usual place", () => {
    expect(normalizeSectionOrder(["files", "nope", "files"])).toEqual(["favorites", "files"])
    expect(normalizeSectionOrder([])).toEqual(["favorites", "files"])
  })

  it("has no workshop section: a stored one is ignored", () => {
    expect(normalizeSectionOrder(["workshop", "files", "favorites"])).toEqual([
      "files",
      "favorites",
    ])
    expect([...DEFAULT_SECTION_ORDER]).toEqual(["favorites", "files"])
  })

  it("moves the shown sections into the places the shown ones take", () => {
    expect(withVisibleOrder(["favorites", "files"], ["files", "favorites"])).toEqual([
      "files",
      "favorites",
    ])
    expect(moveInList(["favorites", "files"], "files", -1)).toEqual(["files", "favorites"])
    expect(moveInList(["favorites", "files"], "files", 1)).toBeNull()
  })

  it("remembers the order, the hidden sections and the Create button on this device", () => {
    const store = usePanelSectionsStore.getState()
    act(() => {
      store.setVisibleOrder(["files", "favorites"])
      store.setHidden("favorites", true)
      store.setCreateButton(false)
    })
    expect(JSON.parse(localStorage.getItem("amby:files-panel-layout")!)).toEqual({
      order: ["files", "favorites"],
      hidden: ["favorites"],
      createButton: false,
      view: "tree",
    })
    act(() => usePanelSectionsStore.getState().resetOrder())
    expect(usePanelSectionsStore.getState().order).toEqual(["favorites", "files"])
  })

  function Headings({ onToggle }: { onToggle: () => void }) {
    const ref = React.useRef<HTMLDivElement>(null)
    const items: PanelSectionId[] = ["favorites", "files"]
    const { begin } = useStackDrag((order) =>
      usePanelSectionsStore.getState().setVisibleOrder(order),
    )
    return (
      <div ref={ref}>
        {items.map((id) => (
          <PanelSectionFrameContext.Provider
            key={id}
            value={{
              id,
              onDragStart: (event) =>
                begin({ id, items, event, container: ref.current!, row: event.currentTarget }),
            }}
          >
            <PanelSectionHeading title={id} open onToggle={onToggle} />
          </PanelSectionFrameContext.Provider>
        ))}
      </div>
    )
  }

  it("drags a section by its heading; a press that does not move still folds it", () => {
    const onToggle = vi.fn()
    const { getByRole } = render(<Headings onToggle={onToggle} />)
    const heading = getByRole("button", { name: "favorites" })
    fireEvent.pointerDown(heading, { button: 0, clientY: 0 })
    act(() => {
      window.dispatchEvent(new MouseEvent("pointerup"))
    })
    fireEvent.click(heading)
    expect(onToggle).toHaveBeenCalledTimes(1)

    fireEvent.pointerDown(heading, { button: 0, clientY: 0 })
    act(() => {
      window.dispatchEvent(new MouseEvent("pointermove", { clientY: 100 }))
      window.dispatchEvent(new MouseEvent("pointerup"))
    })
    // The release of a drag is not a click.
    fireEvent.click(heading)
    expect(onToggle).toHaveBeenCalledTimes(1)
    expect(usePanelSectionsStore.getState().order).toEqual(["files", "favorites"])
  })

  const titles = { favorites: "Favorites", files: "Files" }
  const renderSettings = () =>
    render(
      <PanelSettingsView available={["favorites", "files"]} titles={titles} onClose={vi.fn()} />,
    )

  it("moves a section in the settings by its grip, and Escape puts it back", () => {
    const { getAllByRole } = renderSettings()
    const grips = () => getAllByRole("button", { name: "filesPanel.sectionMove" })
    fireEvent.pointerDown(grips()[0], { button: 0, clientY: 0 })
    act(() => {
      window.dispatchEvent(new MouseEvent("pointermove", { clientY: 100 }))
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }))
    })
    expect(usePanelSectionsStore.getState().order).toEqual(["favorites", "files"])

    fireEvent.pointerDown(grips()[0], { button: 0, clientY: 0 })
    act(() => {
      window.dispatchEvent(new MouseEvent("pointermove", { clientY: 100 }))
      window.dispatchEvent(new MouseEvent("pointerup"))
    })
    expect(usePanelSectionsStore.getState().order).toEqual(["files", "favorites"])
  })

  it("moves a section by one place with the arrow keys on its grip", () => {
    const { getAllByRole } = renderSettings()
    fireEvent.keyDown(getAllByRole("button", { name: "filesPanel.sectionMove" })[1], {
      key: "ArrowUp",
    })
    expect(usePanelSectionsStore.getState().order).toEqual(["files", "favorites"])
  })

  it("hides sections but never the last one shown, and hides the Create button", () => {
    const { getByRole } = renderSettings()
    fireEvent.click(getByRole("switch", { name: "Favorites" }))
    expect(usePanelSectionsStore.getState().hidden).toEqual(["favorites"])
    expect(getByRole("switch", { name: "Files" }).hasAttribute("disabled")).toBe(true)
    fireEvent.click(getByRole("switch", { name: "filesPanel.createButtonShown" }))
    expect(usePanelSectionsStore.getState().createButton).toBe(false)
  })

  it("offers the workspace only to a file panel docked on the right", () => {
    const { queryByRole, unmount } = renderSettings()
    expect(queryByRole("switch", { name: "filesPanel.workspaceShown" })).toBeNull()
    unmount()
    const { getByRole } = render(
      <PanelSideContext.Provider value="right">
        <PanelSettingsView available={["favorites", "files"]} titles={titles} onClose={vi.fn()} />
      </PanelSideContext.Provider>,
    )
    const shown = getByRole("switch", { name: "filesPanel.workspaceShown" })
    expect(shown.getAttribute("aria-checked")).toBe("true")
    fireEvent.click(shown)
    expect(shown.getAttribute("aria-checked")).toBe("false")
    expect(JSON.parse(localStorage.getItem("amby:files-panel-layout")!).workspace).toBe(false)
  })
})
