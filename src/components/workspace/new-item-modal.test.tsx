// @vitest-environment happy-dom
import * as React from "react"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { BookMarked, Feather, FileText, FlaskConical, Shapes, Sparkles } from "lucide-react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import i18n from "@/lib/i18n"
import {
  useCreateSections,
  useEmptyTabSections,
  type CreateSectionOption,
  type CreateSectionProvider,
} from "@/lib/modules/host"
import { listNoteTemplates } from "@/lib/storage"
import { NewItemMenu, NewItemModal } from "./new-item-modal"
import { usePluginActionContextStore } from "./plugin-action-context"
import { useWebTabStore } from "./web-tab/web-tab-store"

vi.mock("@/lib/storage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/storage")>()),
  listNoteTemplates: vi.fn(),
}))

vi.mock("@/lib/modules/host", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/modules/host")>()),
  useCreateSections: vi.fn(),
  useEmptyTabSections: vi.fn(() => []),
}))

const mockListTemplates = vi.mocked(listNoteTemplates)
const mockCreateSections = vi.mocked(useCreateSections)

function openDropdown(trigger: HTMLElement) {
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false })
  fireEvent.click(trigger)
}

function makePluginSection(
  id: string,
  titleKey: string,
  count: number,
  withGroup = false,
): CreateSectionProvider {
  const options: CreateSectionOption[] = Array.from({ length: count }, (_, idx) => ({
    id: `opt-${idx + 1}`,
    icon: FileText,
    title: `${id}-item-${idx + 1}`,
    onSelect: vi.fn(),
  }))
  if (withGroup) {
    options.push({
      id: "ref-char",
      icon: BookMarked,
      title: "Персонаж",
      group: "reference",
      onSelect: vi.fn(),
    })
  }
  return {
    id,
    titleKey,
    icon:
      id === "creative"
        ? Feather
        : id === "excalidraw"
          ? Shapes
          : id === "research"
            ? FlaskConical
            : Sparkles,
    getOptions: () => options,
    ...(withGroup
      ? {
          dropdownGroups: {
            reference: {
              dataId: `${id}:reference`,
              labelKey: "newItem.database",
              icon: BookMarked,
            },
          },
        }
      : {}),
  }
}

beforeEach(async () => {
  vi.clearAllMocks()
  await i18n.changeLanguage("ru")
  mockListTemplates.mockResolvedValue([])
  mockCreateSections.mockReturnValue([])
  vi.mocked(useEmptyTabSections).mockReturnValue([])
  usePluginActionContextStore.setState({ context: null })
  useWebTabStore.setState({ openWebPage: null })
})

afterEach(cleanup)

describe("NewItemMenu", () => {
  it("opens a compact context menu with core items and respects disabled modules", async () => {
    const onCreateNote = vi.fn()
    const onCreateFolder = vi.fn()
    const onCreateDatabase = vi.fn()

    render(
      <NewItemMenu
        onCreateNote={onCreateNote}
        onCreateFolder={onCreateFolder}
        onCreateCanvas={vi.fn()}
        onCreateSketch={vi.fn()}
        onCreateDatabase={onCreateDatabase}
        canCreateDatabase
        canvasEnabled={false}
        sketchEnabled={false}
      >
        <button type="button">Создать</button>
      </NewItemMenu>,
    )

    openDropdown(screen.getByRole("button", { name: "Создать" }))
    const menu = await screen.findByRole("menu", { name: "Создать" })
    expect(menu.querySelector('[data-new-item="note"]')).toBeTruthy()
    expect(menu.querySelector('[data-new-item="folder"]')).toBeTruthy()
    expect(menu.querySelector('[data-new-item="database"]')).toBeTruthy()
    expect(menu.querySelector('[data-new-item="canvas"]')).toBeNull()
    expect(menu.querySelector('[data-new-item="sketch"]')).toBeNull()

    fireEvent.click(menu.querySelector('[data-new-item="database"]')!)
    expect(onCreateDatabase).toHaveBeenCalledTimes(1)
  })

  it("shows Web page next to notes only when the Browser module exposes its action", async () => {
    const openWebPage = vi.fn()
    render(
      <NewItemMenu
        onCreateNote={vi.fn()}
        onCreateFolder={vi.fn()}
        onCreateCanvas={vi.fn()}
        onCreateSketch={vi.fn()}
      >
        <button type="button">Создать</button>
      </NewItemMenu>,
    )

    openDropdown(screen.getByRole("button", { name: "Создать" }))
    let menu = await screen.findByRole("menu", { name: "Создать" })
    expect(menu.querySelector('[data-new-item="web"]')).toBeNull()
    fireEvent.keyDown(menu, { key: "Escape" })

    act(() => useWebTabStore.setState({ openWebPage }))

    openDropdown(screen.getByRole("button", { name: "Создать" }))
    menu = await screen.findByRole("menu", { name: "Создать" })
    const items = Array.from(menu.querySelectorAll<HTMLElement>("[data-new-item]")).map(
      (el) => el.dataset.newItem,
    )
    expect(items.indexOf("web")).toBeGreaterThan(items.indexOf("note"))
    expect(items.indexOf("web")).toBeLessThan(items.indexOf("folder"))

    fireEvent.click(menu.querySelector('[data-new-item="web"]')!)
    await waitFor(() => expect(openWebPage).toHaveBeenCalledTimes(1))
  })

  it("blocks opening when onBeforeOpen returns false", () => {
    const onBeforeOpen = vi.fn(() => false)
    render(
      <NewItemMenu
        onBeforeOpen={onBeforeOpen}
        onCreateNote={vi.fn()}
        onCreateFolder={vi.fn()}
        onCreateCanvas={vi.fn()}
        onCreateSketch={vi.fn()}
      >
        <button type="button">Создать</button>
      </NewItemMenu>,
    )

    openDropdown(screen.getByRole("button", { name: "Создать" }))
    expect(onBeforeOpen).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole("menu")).toBeNull()
  })

  it("places templates in a submenu and passes the chosen template name", async () => {
    mockListTemplates.mockResolvedValue([
      { name: "Встреча", path: "Templates/Встреча.md" },
      { name: "План", path: "Templates/План.md" },
    ])
    const onCreateFromTemplate = vi.fn()

    render(
      <NewItemMenu
        onCreateNote={vi.fn()}
        onCreateFolder={vi.fn()}
        onCreateCanvas={vi.fn()}
        onCreateSketch={vi.fn()}
        onCreateFromTemplate={onCreateFromTemplate}
      >
        <button type="button">Создать</button>
      </NewItemMenu>,
    )

    openDropdown(screen.getByRole("button", { name: "Создать" }))
    const menu = await screen.findByRole("menu", { name: "Создать" })
    await waitFor(() => expect(mockListTemplates).toHaveBeenCalledTimes(1))

    const trigger = menu.querySelector<HTMLElement>('[data-new-item="template"]')!
    expect(trigger).toBeTruthy()
    fireEvent.keyDown(trigger, { key: "ArrowRight" })

    const tplItem = await screen.findByText("Встреча")
    fireEvent.click(tplItem)
    expect(onCreateFromTemplate).toHaveBeenCalledWith("Встреча")
  })

  it("inlines a single tiny plugin without groups and folds larger plugins into submenus", async () => {
    mockCreateSections.mockReturnValue([makePluginSection("mini", "newItem.title", 2, false)])

    const { rerender } = render(
      <NewItemMenu
        onCreateNote={vi.fn()}
        onCreateFolder={vi.fn()}
        onCreateCanvas={vi.fn()}
        onCreateSketch={vi.fn()}
      >
        <button type="button">Создать</button>
      </NewItemMenu>,
    )

    openDropdown(screen.getByRole("button", { name: "Создать" }))
    let menu = await screen.findByRole("menu", { name: "Создать" })
    expect(menu.querySelector('[data-new-item="mini:opt-1"]')).toBeTruthy()
    expect(menu.querySelector('[data-new-item="section:mini"]')).toBeNull()
    fireEvent.keyDown(menu, { key: "Escape" })

    mockCreateSections.mockReturnValue([makePluginSection("creative", "newItem.title", 3, true)])
    rerender(
      <NewItemMenu
        onCreateNote={vi.fn()}
        onCreateFolder={vi.fn()}
        onCreateCanvas={vi.fn()}
        onCreateSketch={vi.fn()}
      >
        <button type="button">Создать</button>
      </NewItemMenu>,
    )

    openDropdown(screen.getByRole("button", { name: "Создать" }))
    menu = await screen.findByRole("menu", { name: "Создать" })
    const pluginTrigger = menu.querySelector<HTMLElement>('[data-new-item="section:creative"]')!
    expect(pluginTrigger).toBeTruthy()
    expect(menu.querySelector('[data-new-item="creative:opt-1"]')).toBeNull()

    fireEvent.keyDown(pluginTrigger, { key: "ArrowRight" })
    expect(await screen.findByText("creative-item-1")).toBeTruthy()
    expect(screen.getByText("Персонаж")).toBeTruthy()
  })

  it("offers the standing actions of a plugin that has nothing of its own while its panel is closed", async () => {
    const run = vi.fn()
    const context = { activatePanel: vi.fn(), openTab: vi.fn() }
    usePluginActionContextStore.setState({ context })
    mockCreateSections.mockReturnValue([makePluginSection("creative", "newItem.title", 0)])
    vi.mocked(useEmptyTabSections).mockReturnValue([
      {
        id: "creative",
        titleKey: "newItem.title",
        actions: ["story", "universe", "workshop"].map((id) => ({
          id,
          labelKey: "newItem.note",
          icon: Feather,
          run,
        })),
      },
    ])
    render(
      <NewItemMenu
        onCreateNote={vi.fn()}
        onCreateFolder={vi.fn()}
        onCreateCanvas={vi.fn()}
        onCreateSketch={vi.fn()}
      >
        <button type="button">Создать</button>
      </NewItemMenu>,
    )
    openDropdown(screen.getByRole("button", { name: "Создать" }))
    const menu = await screen.findByRole("menu", { name: "Создать" })
    // Two are few enough to stand in the menu itself; what only opens the plugin is left out.
    expect(menu.querySelector('[data-new-item="creative:universe"]')).toBeTruthy()
    expect(menu.querySelector('[data-new-item="creative:workshop"]')).toBeNull()
    fireEvent.click(menu.querySelector('[data-new-item="creative:story"]')!)
    expect(run).toHaveBeenCalledWith(context)
  })

  it("lends a choice of a plugin the panels and tabs of the workspace", async () => {
    const context = { activatePanel: vi.fn(), openTab: vi.fn() }
    usePluginActionContextStore.setState({ context })
    const section = makePluginSection("mini", "newItem.title", 1)
    const [option] = section.getOptions()
    mockCreateSections.mockReturnValue([section])
    render(
      <NewItemMenu
        onCreateNote={vi.fn()}
        onCreateFolder={vi.fn()}
        onCreateCanvas={vi.fn()}
        onCreateSketch={vi.fn()}
      >
        <button type="button">Создать</button>
      </NewItemMenu>,
    )
    openDropdown(screen.getByRole("button", { name: "Создать" }))
    const menu = await screen.findByRole("menu", { name: "Создать" })
    fireEvent.click(menu.querySelector('[data-new-item="mini:opt-1"]')!)
    expect(option.onSelect).toHaveBeenCalledWith(context)
  })

  it("folds overflow plugins into More plugins when more than three plugin sections exist", async () => {
    mockCreateSections.mockReturnValue([
      makePluginSection("creative", "newItem.note", 3),
      makePluginSection("excalidraw", "newItem.canvas", 3),
      makePluginSection("research", "newItem.folder", 3),
      makePluginSection("extra", "newItem.sketch", 3),
    ])

    render(
      <NewItemMenu
        onCreateNote={vi.fn()}
        onCreateFolder={vi.fn()}
        onCreateCanvas={vi.fn()}
        onCreateSketch={vi.fn()}
      >
        <button type="button">Создать</button>
      </NewItemMenu>,
    )

    openDropdown(screen.getByRole("button", { name: "Создать" }))
    const menu = await screen.findByRole("menu", { name: "Создать" })
    expect(menu.querySelector('[data-new-item="section:creative"]')).toBeTruthy()
    expect(menu.querySelector('[data-new-item="section:excalidraw"]')).toBeTruthy()
    expect(menu.querySelector('[data-new-item="section:research"]')).toBeNull()
    expect(menu.querySelector('[data-new-item="section:more-plugins"]')).toBeTruthy()
  })
})

describe("NewItemModal", () => {
  it("renders the compact menu fallback with collapsible plugin sections", async () => {
    mockCreateSections.mockReturnValue([makePluginSection("creative", "newItem.title", 2, true)])
    const onCreateNote = vi.fn()
    const onClose = vi.fn()

    render(
      <NewItemModal
        open
        onClose={onClose}
        onCreateNote={onCreateNote}
        onCreateFolder={vi.fn()}
        onCreateCanvas={vi.fn()}
        onCreateSketch={vi.fn()}
      />,
    )

    const dialog = await screen.findByRole("dialog", { name: "Создать новый элемент" })
    const pluginBtn = dialog.querySelector<HTMLElement>('[data-new-item="section:creative"]')!
    expect(dialog.querySelector('[data-new-item="creative:opt-1"]')).toBeNull()
    fireEvent.click(pluginBtn)
    expect(dialog.querySelector('[data-new-item="creative:opt-1"]')).toBeTruthy()
    expect(screen.getByText("Персонаж")).toBeTruthy()

    fireEvent.click(dialog.querySelector('[data-new-item="note"]')!)
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(onCreateNote).toHaveBeenCalledTimes(1)
  })

  it("offers Web page in NewItemModal only when the Browser module exposes its action", async () => {
    const openWebPage = vi.fn()
    const onClose = vi.fn()
    render(
      <NewItemModal
        open
        onClose={onClose}
        onCreateNote={vi.fn()}
        onCreateFolder={vi.fn()}
        onCreateCanvas={vi.fn()}
        onCreateSketch={vi.fn()}
      />,
    )
    const dialog = await screen.findByRole("dialog", { name: "Создать новый элемент" })
    expect(dialog.querySelector('[data-new-item="web"]')).toBeNull()

    act(() => useWebTabStore.setState({ openWebPage }))
    fireEvent.click(dialog.querySelector('[data-new-item="web"]')!)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it("leaves the focus on the web page that it opened, not on what was focused before", async () => {
    const field = document.createElement("input")
    const before = document.createElement("button")
    document.body.append(before, field)
    useWebTabStore.setState({ openWebPage: () => field.focus() })
    before.focus()
    const props = {
      onCreateNote: vi.fn(),
      onCreateFolder: vi.fn(),
      onCreateCanvas: vi.fn(),
      onCreateSketch: vi.fn(),
    }
    function Harness() {
      const [open, setOpen] = React.useState(true)
      return <NewItemModal {...props} open={open} onClose={() => setOpen(false)} />
    }
    render(<Harness />)
    const dialog = await screen.findByRole("dialog", { name: "Создать новый элемент" })

    fireEvent.click(dialog.querySelector('[data-new-item="web"]')!)

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)))
    expect(document.activeElement).toBe(field)
    before.remove()
    field.remove()
  })
})
