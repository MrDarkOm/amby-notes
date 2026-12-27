// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import i18n from "@/lib/i18n"
import { DocumentHeader, type DocumentHeaderProps } from "./document-header"
import type { TreeItem } from "../sidebar-tree"
import { fileManagerPlace } from "../show-in-file-manager"

const tree: TreeItem[] = [
  {
    id: "f1",
    path: "/v/Books",
    name: "Books",
    type: "folder",
    children: [{ id: "n1", path: "/v/Books/Note.md", name: "Note", type: "file" }],
  },
]

function props(over: Partial<DocumentHeaderProps> = {}): DocumentHeaderProps {
  return {
    hasDocument: true,
    docId: "n1",
    docTitle: "Note",
    docPath: "/v/Books/Note.md",
    treeItems: tree,
    onOpenItem: vi.fn(),
    onBack: vi.fn(),
    onForward: vi.fn(),
    canGoBack: true,
    canGoForward: false,
    viewMode: "live",
    onViewModeChange: vi.fn(),
    contentWidth: "normal",
    onContentWidthChange: vi.fn(),
    nestedNotes: [],
    nestedNotesPlacement: "top",
    onRequestAttachLayer: vi.fn(),
    onRequestMove: vi.fn(),
    onRequestMerge: vi.fn(),
    onCopyPath: vi.fn(),
    onRequestRename: vi.fn(),
    moreActionsOpen: true,
    onMoreActionsOpenChange: vi.fn(),
    onToggleFavorite: vi.fn(),
    onOpenInNewTab: vi.fn(),
    onSplitRight: vi.fn(),
    onSplitDown: vi.fn(),
    onShowInExplorer: vi.fn(),
    onDeleteFile: vi.fn(),
    ...over,
  }
}

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(800)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const rows = () => screen.getAllByRole("menuitem").map((item) => item.textContent?.trim())

describe("the note's header, drawn by the shared bar", () => {
  it("shows the folders as links and the note as the page", () => {
    const onOpenItem = vi.fn()
    render(<DocumentHeader {...props({ moreActionsOpen: false, onOpenItem })} />)
    fireEvent.click(screen.getByRole("button", { name: "Books" }))
    expect(onOpenItem).toHaveBeenCalledWith("f1")
    expect(screen.queryByRole("button", { name: "Note" })).toBeNull()
    expect(screen.getByText("Note")).toBeTruthy()
  })

  it("names the history controls and preserves their navigation state", () => {
    const onBack = vi.fn()
    render(<DocumentHeader {...props({ moreActionsOpen: false, onBack })} />)
    const back = screen.getByRole("button", { name: i18n.t("settings.shortcuts.back") })
    const forward = screen.getByRole("button", { name: i18n.t("settings.shortcuts.forward") })
    fireEvent.click(back)
    expect(onBack).toHaveBeenCalledTimes(1)
    expect((forward as HTMLButtonElement).disabled).toBe(true)
  })

  it("renders nothing with the navigation hidden", () => {
    const { container } = render(<DocumentHeader {...props({ hideNavigation: true })} />)
    expect(container.firstChild).toBeNull()
  })

  it("keeps the menu of a note in its order, with a separator between the groups", () => {
    render(<DocumentHeader {...props()} />)
    expect(rows()).toEqual([
      "Редактирование✓",
      "Исходный код",
      "Чтение",
      "Ширина контента",
      "Скрыть статусную панель",
      "Добавить слой",
      "Добавить в избранное",
      "Открыть в новой вкладке",
      "Разделить вправо",
      "Разделить вниз",
      "Переместить файл в…",
      "Объединить с…",
      "Копировать путь",
      `Показать в ${fileManagerPlace()}`,
      "Переименовать",
      "В архив",
      "Удалить файл",
    ])
    expect(screen.getAllByRole("separator")).toHaveLength(4)
    // The mode in use carries the mark.
    expect(
      within(screen.getByRole("menuitem", { name: /Редактирование/ })).getByText("✓"),
    ).toBeTruthy()
  })

  it("offers the instructions for an agent in the menu of a database, and only there", () => {
    const onCopyAgentGuide = vi.fn()
    const { unmount } = render(
      <DocumentHeader {...props({ activeLayer: "database", onCopyAgentGuide })} />,
    )
    fireEvent.click(screen.getByRole("menuitem", { name: "Копировать инструкции для агента" }))
    expect(onCopyAgentGuide).toHaveBeenCalledTimes(1)
    unmount()
    // Without the callback (the browser fallback) there is no row; a note never has it.
    render(<DocumentHeader {...props({ activeLayer: "database" })} />)
    expect(screen.queryByRole("menuitem", { name: /для агента/ })).toBeNull()
    cleanup()
    render(<DocumentHeader {...props({ onCopyAgentGuide })} />)
    expect(screen.queryByRole("menuitem", { name: /для агента/ })).toBeNull()
  })

  it("runs the rows the surface gave, and disables the ones it did not", () => {
    const onToggleFavorite = vi.fn()
    const onViewModeChange = vi.fn()
    render(
      <DocumentHeader
        {...props({ onToggleFavorite, onViewModeChange, onDeleteFile: undefined })}
      />,
    )
    fireEvent.click(screen.getByRole("menuitem", { name: "Чтение" }))
    expect(onViewModeChange).toHaveBeenCalledWith("read")
    expect(
      screen.getByRole("menuitem", { name: "Удалить файл" }).getAttribute("aria-disabled"),
    ).toBe("true")
  })

  it("offers the layers of a note with several and the export of the layer in view", () => {
    render(
      <DocumentHeader
        {...props({
          activeLayer: "canvas",
          canvasEnabled: true,
          linkedLayers: { canvas: true, sketch: false, database: false, note: true },
        })}
      />,
    )
    expect(rows()).toEqual(
      expect.arrayContaining([
        "Основной слой",
        "Переключить слой",
        "Добавить слой",
        "Убрать слой",
        "Экспорт",
      ]),
    )
    // A canvas has no content width of its own.
    expect(rows()).not.toContain("Ширина контента")
  })

  it("omits the layer switch in a database file with Supernotes off", () => {
    render(
      <DocumentHeader
        {...props({
          docPath: "/v/Project/Project.json",
          activeLayer: "database",
          databasesEnabled: true,
          supernotesEnabled: false,
          linkedLayers: { canvas: false, sketch: false, database: false, note: false },
        })}
      />,
    )
    expect(rows()).not.toContain("Переключить слой")
    expect(screen.queryByRole("button", { name: "Редактор текста" })).toBeNull()
  })

  it("shows the layer switch only for a note with more than one layer", () => {
    const { rerender } = render(<DocumentHeader {...props({ moreActionsOpen: false })} />)
    expect(screen.queryByRole("button", { name: "Холст" })).toBeNull()
    rerender(
      <DocumentHeader
        {...props({
          moreActionsOpen: false,
          canvasEnabled: true,
          linkedLayers: { canvas: true, sketch: false, database: false, note: true },
        })}
      />,
    )
    expect(screen.getAllByRole("button", { name: "Холст" }).length).toBeGreaterThan(0)
  })

  it.each(["canvas", "sketch", "database"] as const)(
    "offers no detach or delete on the %s button of a held page, and both elsewhere",
    (layer) => {
      const label = { canvas: "canvasLayer", sketch: "sketchLayer", database: "databaseLayer" }
      const header = (recoveryHeld: boolean) => (
        <DocumentHeader
          {...props({
            moreActionsOpen: false,
            recoveryHeld,
            databasesEnabled: true,
            linkedLayers: { canvas: true, sketch: true, database: true, note: true },
            onUnlinkLayer: vi.fn(),
            onDeleteLayer: vi.fn(),
          })}
        />
      )
      const open = () =>
        fireEvent.contextMenu(
          screen.getByRole("button", { name: i18n.t(`docEditor.${label[layer]}`) }),
        )
      const offered = () =>
        ["docEditor.detach", "docEditor.delete"].filter((key) =>
          screen.queryByRole("menuitem", { name: i18n.t(key) }),
        )
      render(header(true))
      open()
      expect(offered()).toEqual([])
      cleanup()
      render(header(false))
      open()
      expect(offered()).toEqual(["docEditor.detach", "docEditor.delete"])
    },
  )
})
