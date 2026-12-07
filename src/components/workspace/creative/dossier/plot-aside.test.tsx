// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  useDatabaseStore,
  type DatabaseNoteContext,
  type DatabaseRow,
  type NoteReference,
  type ProjectTextSummary,
} from "@amby/plugin-api"
import { setupCreativeTestI18n } from "../locales/test-setup.test-support"
import { useCreativeNavStore } from "../creative-nav-store"
import {
  catalog,
  storySummary,
  workshopSection as section,
  workshopSummary,
} from "../project-fixtures.test-support"
import { useProjectStore } from "../project-store"
import { arcColor } from "../workshop/plot-model"
import { DossierFrame } from "./dossier-frame"
import { CreativeNoteProvider } from "./creative-note-provider"

const storage = vi.hoisted(() => ({
  getDatabaseNoteContext: vi.fn(),
  listNoteReferences: vi.fn(),
  queryDatabase: vi.fn(),
  listTextStats: vi.fn(),
  resolveDatabaseAssetPaths: vi.fn(),
  updateDatabaseRelationValue: vi.fn(),
  createWorkshopEntity: vi.fn(),
}))
vi.mock("@amby/plugin-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@amby/plugin-api")>()),
  ...storage,
}))

function row(noteId: string, title: string, values: Record<string, unknown> = {}): DatabaseRow {
  return {
    noteId,
    title,
    relativePath: `${noteId}.md`,
    parentNoteId: null,
    depth: 0,
    categoryPath: [],
    valuesJson: JSON.stringify(values),
    rowRevision: `rev-${noteId}`,
  }
}
const rel = (...ids: string[]) => ({ type: "relation", targetNoteIds: ids })
const page = (noteId: string, title: string, order: string, extra: Record<string, unknown> = {}) =>
  row(noteId, title, {
    lvl: { type: "select", optionId: "chapter" },
    ord: { type: "text", value: order },
    ...extra,
  })

const text: ProjectTextSummary = {
  databaseId: "db_text",
  properties: {
    level: "lvl",
    parent: "par",
    order: "ord",
    format: null,
    status: null,
    anchors: "tanc",
    arcs: "tarc",
    characters: null,
    pov: null,
    places: null,
    storyTime: null,
  },
  levels: [{ id: "chapter", icon: null, name: "Глава", color: null, state: "ok" }],
  formats: [],
  statusOptions: [],
}

function world(withPlot = true) {
  return workshopSummary("w", {
    name: "Мир",
    sections: [
      section("characters", {
        role: "characters",
        databaseId: "db_chars",
        databaseName: "Персонажи",
      }),
      ...(withPlot
        ? [
            section("anchors", {
              role: "anchors",
              databaseId: "db_anch",
              databaseName: "Якоря",
              storiesPropertyId: "ast",
              arcsPropertyId: "aarc",
            }),
            section("arcs", {
              role: "arcs",
              databaseId: "db_arcs",
              databaseName: "Арки",
              charactersPropertyId: "who",
            }),
          ]
        : []),
    ],
    stories: [
      storySummary("s1", { workshopId: "w", name: "Дом", databaseId: "db_text", text }),
      storySummary("s2", {
        workshopId: "w",
        name: "Лес",
        databaseId: "db_text2",
        text: { ...text, databaseId: "db_text2" },
      }),
    ],
  })
}

let ROWS: Record<string, DatabaseRow[]> = {}

function resetRows() {
  ROWS = {
    db_text: [
      page("p1", "Глава 1", "a0", { tanc: rel("a1"), tarc: rel("r1") }),
      page("p2", "Глава 2", "a1"),
      page("p3", "Глава 3", "a2", { tanc: rel("a2"), tarc: rel("r1", "r2") }),
      page("p4", "Глава 4", "a3", { tarc: rel("r1") }),
    ],
    db_text2: [page("q1", "Лесная глава", "a0", { tarc: rel("r1") })],
    db_anch: [
      row("a1", "Встреча", { ast: rel("note_s1"), aarc: rel("r1") }),
      row("a2", "Финал", { ast: rel("note_s1"), aarc: rel("r1") }),
      row("a3", "Мечта", { ast: rel("note_s1"), aarc: rel("r1") }),
      row("a4", "Чужой", { aarc: rel("r2") }),
    ],
    db_arcs: [row("r1", "Любовь", { who: rel("anna") }), row("r2", "Месть")],
    db_chars: [row("anna", "Анна"), row("bob", "Боб")],
  }
}

function context(databaseId: string, noteId: string, title: string): DatabaseNoteContext {
  return {
    vaultGeneration: 1,
    databaseId,
    databaseTitle: databaseId,
    databaseIcon: null,
    manifestRevision: "m",
    locked: false,
    properties: [],
    row: row(noteId, title),
  }
}

function mount(noteId: string, onOpenNote = vi.fn(), vaultPath = "/vault") {
  render(
    <CreativeNoteProvider noteId={noteId}>
      <DossierFrame
        noteId={noteId}
        vaultPath={vaultPath}
        content=""
        canJump
        scrollToHeading={vi.fn()}
        onOpenNote={onOpenNote}
      >
        <div data-testid="editor">editor</div>
      </DossierFrame>
    </CreativeNoteProvider>,
  )
  return onOpenNote
}

const settle = () => act(async () => {})
const useNote = (databaseId: string, noteId: string, title: string) =>
  storage.getDatabaseNoteContext.mockResolvedValue(context(databaseId, noteId, title))

describe("the plot beside a page of the text", () => {
  beforeEach(async () => {
    await setupCreativeTestI18n("ru")
    resetRows()
    localStorage.clear()
    storage.updateDatabaseRelationValue.mockReset().mockResolvedValue({})
    storage.createWorkshopEntity.mockReset().mockResolvedValue({ noteId: "new-anchor" })
    storage.getDatabaseNoteContext.mockReset()
    storage.listNoteReferences.mockReset().mockResolvedValue([])
    storage.listTextStats.mockReset().mockResolvedValue([])
    storage.resolveDatabaseAssetPaths.mockReset().mockResolvedValue({ paths: [] })
    storage.queryDatabase
      .mockReset()
      .mockImplementation(async ({ databaseId }: { databaseId: string }) => ({
        rows: ROWS[databaseId] ?? [],
        nextCursor: null,
        totalCount: (ROWS[databaseId] ?? []).length,
        diagnostics: [],
      }))
    useProjectStore.getState().reset()
    useDatabaseStore.getState().reset(1)
    useCreativeNavStore.setState({ dataNonce: 0 })
    act(() => useProjectStore.getState().setCatalog(catalog([world()])))
  })
  afterEach(cleanup)

  const aside = () => screen.findByRole("complementary", { name: "Сюжет страницы" })

  it("shows the anchors of the page, the nearest bound ones around it and its arcs", async () => {
    useNote("db_text", "p3", "Глава 3")
    const onOpenNote = mount("p3")
    const region = await aside()
    const block = (title: string) =>
      within(region).getByRole("heading", { name: title }).parentElement as HTMLElement
    expect(within(block("Якоря этой страницы")).getByText("Финал")).toBeTruthy()
    // Before it, the anchor of chapter 1; after it nothing is bound, so the first one ahead.
    expect(within(block("Отталкиваемся от")).getByText("Встреча")).toBeTruthy()
    expect(within(block("Отталкиваемся от")).getByText("на странице «Глава 1»")).toBeTruthy()
    expect(within(block("Должны прийти к")).getByText("Мечта")).toBeTruthy()
    expect(within(block("Должны прийти к")).getByText("впереди, ещё не привязан")).toBeTruthy()
    const arcs = block("Сюжетные линии")
    expect(within(arcs).getByText("Любовь")).toBeTruthy()
    expect(within(arcs).getByText("Месть")).toBeTruthy()
    const dot = within(arcs).getByText("Любовь").previousElementSibling as HTMLElement
    expect(dot.style.backgroundColor).not.toBe("")
    expect(arcColor("r1")).toBeTruthy()

    fireEvent.click(within(block("Должны прийти к")).getByRole("button", { name: /Мечта/ }))
    expect(onOpenNote).toHaveBeenLastCalledWith("a3")
    fireEvent.click(within(block("Якоря этой страницы")).getByRole("button", { name: "Финал" }))
    expect(onOpenNote).toHaveBeenLastCalledWith("a2")
    fireEvent.click(within(arcs).getByRole("button", { name: "Месть" }))
    expect(onOpenNote).toHaveBeenLastCalledWith("r2")
  })

  it("takes the nearest bound anchors of a page that has none of its own", async () => {
    useNote("db_text", "p2", "Глава 2")
    mount("p2")
    const region = await aside()
    expect(within(region).getByText("Встреча")).toBeTruthy()
    expect(within(region).getByText("Финал")).toBeTruthy()
    expect(within(region).getByRole("button", { name: "Привязать якорь" })).toBeTruthy()
    expect(within(region).queryByRole("heading", { name: "Сюжетные линии" })).toBeNull()
    expect(within(region).queryByText("впереди, ещё не привязан")).toBeNull()
  })

  it("omits empty neighbouring and arc blocks when the page has an anchor", async () => {
    ROWS.db_anch = [row("a1", "Встреча", { ast: rel("note_s1") })]
    ROWS.db_text = [page("p1", "Глава 1", "a0", { tanc: rel("a1") })]
    useNote("db_text", "p1", "Глава 1")
    mount("p1")
    const region = await aside()
    expect(within(region).getByText("Встреча")).toBeTruthy()
    expect(within(region).getAllByRole("heading")).toHaveLength(1)
  })

  it("binds an existing story anchor from the page with Ahead first", async () => {
    useNote("db_text", "p3", "Глава 3")
    mount("p3")
    fireEvent.keyDown(within(await aside()).getByRole("button", { name: "Привязать якорь" }), {
      key: "Enter",
    })
    const menu = await screen.findByRole("menu")
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((item) => item.textContent),
    ).toEqual(["Мечта", "Встреча", "Новый якорь"])
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Мечта" }))
    await waitFor(() =>
      expect(storage.updateDatabaseRelationValue).toHaveBeenCalledWith(
        expect.objectContaining({
          databaseId: "db_text",
          noteId: "p3",
          propertyId: "tanc",
          targetNoteIds: ["a2", "a3"],
          expectedRevision: "rev-p3",
        }),
      ),
    )
  })

  it("starts with a compact empty plot and creates and binds an anchor directly", async () => {
    ROWS.db_text = [page("p2", "Глава 2", "a0")]
    ROWS.db_anch = []
    ROWS.db_arcs = []
    useNote("db_text", "p2", "Глава 2")
    mount("p2")
    const region = await aside()
    expect(within(region).getByText("Сюжет: ничего не привязано")).toBeTruthy()
    expect(within(region).queryAllByRole("heading")).toHaveLength(0)
    fireEvent.keyDown(within(region).getByRole("button", { name: "Привязать" }), { key: "Enter" })
    fireEvent.click(await screen.findByRole("menuitem", { name: "Новый якорь" }))
    const field = await screen.findByRole("textbox", { name: "Название якоря" })
    fireEvent.change(field, { target: { value: "Поворот" } })
    fireEvent.keyDown(field, { key: "Enter" })
    await waitFor(() =>
      expect(storage.updateDatabaseRelationValue).toHaveBeenCalledWith(
        expect.objectContaining({
          noteId: "p2",
          targetNoteIds: ["new-anchor"],
        }),
      ),
    )
    expect(storage.createWorkshopEntity).toHaveBeenCalledWith(
      expect.objectContaining({
        storyId: "s1",
        sectionId: "anchors",
        title: "Поворот",
      }),
    )
  })

  it("remembers folding per vault without remounting the editor", async () => {
    useNote("db_text", "p1", "Глава 1")
    mount("p1")
    const editor = screen.getByTestId("editor")
    fireEvent.click(within(await aside()).getByRole("button", { name: "Свернуть сюжет" }))
    expect(screen.queryByRole("complementary")).toBeNull()
    expect(screen.getByTestId("editor")).toBe(editor)
    expect(editor.parentElement?.className).toBe("contents")
    cleanup()

    mount("p1")
    expect(await screen.findByRole("button", { name: "Развернуть сюжет" })).toBeTruthy()
    expect(screen.queryByRole("complementary")).toBeNull()
    cleanup()

    mount("p1", vi.fn(), "/different-vault")
    expect(await aside()).toBeTruthy()
  })

  it("never remounts the editor when the answer arrives", async () => {
    useNote("db_text", "p2", "Глава 2")
    mount("p2")
    const before = screen.getByTestId("editor")
    await aside()
    expect(screen.getByTestId("editor")).toBe(before)
  })

  it("adds nothing where the workshop has neither an anchors base nor an arcs base", async () => {
    act(() => useProjectStore.getState().setCatalog(catalog([world(false)])))
    useNote("db_text", "p2", "Глава 2")
    mount("p2")
    await settle()
    expect(screen.queryByRole("complementary")).toBeNull()
    expect(storage.queryDatabase).not.toHaveBeenCalled()
  })

  it("adds nothing to a page of the notes", async () => {
    useNote("db_notes", "n1", "Заметка")
    mount("n1")
    await settle()
    expect(screen.queryByRole("complementary")).toBeNull()
    expect(storage.queryDatabase).not.toHaveBeenCalled()
  })
})

describe("the plot on the page of an arc and of a character", () => {
  beforeEach(async () => {
    await setupCreativeTestI18n("ru")
    resetRows()
    storage.getDatabaseNoteContext.mockReset()
    storage.listNoteReferences.mockReset().mockResolvedValue([])
    storage.listTextStats.mockReset().mockResolvedValue([])
    storage.resolveDatabaseAssetPaths.mockReset().mockResolvedValue({ paths: [] })
    storage.queryDatabase
      .mockReset()
      .mockImplementation(async ({ databaseId }: { databaseId: string }) => ({
        rows: ROWS[databaseId] ?? [],
        nextCursor: null,
        totalCount: (ROWS[databaseId] ?? []).length,
        diagnostics: [],
      }))
    useProjectStore.getState().reset()
    useDatabaseStore.getState().reset(1)
    useCreativeNavStore.setState({ dataNonce: 0 })
    act(() => useProjectStore.getState().setCatalog(catalog([world()])))
  })
  afterEach(cleanup)

  const reference = (over: Partial<NoteReference>): NoteReference => ({
    direction: "in",
    propertyId: "who",
    propertyName: "Персонажи",
    databaseId: "db_arcs",
    databaseName: "Арки",
    noteId: "r1",
    title: "Любовь",
    ...over,
  })

  it("lists an arc's anchors in the order of the text, the unbound last, and its chapters with the span", async () => {
    useNote("db_arcs", "r1", "Любовь")
    // The text pages that point at the arc are references too; they are not listed twice.
    storage.listNoteReferences.mockResolvedValue([
      reference({
        propertyId: "tarc",
        propertyName: "Арки",
        databaseId: "db_text",
        noteId: "p1",
        title: "Глава 1",
      }),
    ])
    const onOpenNote = mount("r1")
    const region = await screen.findByRole("complementary", { name: "Досье" })
    const block = (title: string) =>
      within(region).getByRole("heading", { name: title }).parentElement as HTMLElement
    await within(region).findByText("Встреча")
    const anchors = block("Якоря сюжетной линии")
    expect(within(anchors).getByTitle("По первой привязанной странице")).toBeTruthy()
    const listed = within(anchors)
      .getAllByRole("button")
      .map((button) => button.textContent)
    // Two stories hold chapters of this arc, but only the first binds an anchor to its text.
    expect(listed).toEqual(["Встреча", "Финал", "Мечта"])
    expect(within(anchors).getByText("Не привязаны к тексту")).toBeTruthy()
    expect(within(anchors).queryByText("Чужой")).toBeNull()

    const chapters = block("Главы")
    expect(
      within(chapters)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["Глава 1", "Глава 3", "Глава 4", "Лесная глава"])
    expect(within(chapters).getByText("от «Глава 1» до «Глава 4»")).toBeTruthy()
    // The other story binds the arc to one page only: no span for it.
    expect(within(chapters).getAllByText(/^от «/)).toHaveLength(1)
    expect(within(chapters).getByText("Лес")).toBeTruthy()
    expect(within(region).queryByText("Появляется в")).toBeNull()

    fireEvent.click(within(anchors).getByRole("button", { name: "Финал" }))
    expect(onOpenNote).toHaveBeenLastCalledWith("a2")
    fireEvent.click(within(chapters).getByRole("button", { name: "Глава 3" }))
    expect(onOpenNote).toHaveBeenLastCalledWith("p3")
  })

  it("says so quietly when an arc has no anchors and no chapters", async () => {
    useNote("db_arcs", "r2", "Месть")
    ROWS.db_anch = []
    ROWS.db_text = [page("p1", "Глава 1", "a0")]
    ROWS.db_text2 = []
    mount("r2")
    const region = await screen.findByRole("complementary", { name: "Досье" })
    expect(
      await within(region).findByText("Ни один якорь не указывает на эту сюжетную линию."),
    ).toBeTruthy()
    expect(
      within(region).getByText("Сюжетная линия пока не привязана ни к одной странице текста."),
    ).toBeTruthy()
  })

  it("shows the arcs of a character with their colors, once", async () => {
    useNote("db_chars", "anna", "Анна")
    storage.listNoteReferences.mockResolvedValue([reference({})])
    const onOpenNote = mount("anna")
    const region = await screen.findByRole("complementary", { name: "Досье" })
    const block = await within(region).findByRole("heading", { name: "Сюжетные линии" })
    const arcs = block.parentElement as HTMLElement
    const button = within(arcs).getByRole("button", { name: "Любовь" })
    const dot = button.querySelector("span[aria-hidden]") as HTMLElement
    expect(dot.style.backgroundColor).not.toBe("")
    // The same arc is not repeated among the connections.
    expect(within(region).getAllByText("Любовь")).toHaveLength(1)
    expect(within(region).getByText("Связей пока нет.")).toBeTruthy()
    fireEvent.click(button)
    expect(onOpenNote).toHaveBeenCalledWith("r1")
  })

  it("has no block of arcs for a character that no arc names", async () => {
    useNote("db_chars", "bob", "Боб")
    mount("bob")
    const region = await screen.findByRole("complementary", { name: "Досье" })
    await settle()
    expect(within(region).queryByRole("heading", { name: "Сюжетные линии" })).toBeNull()
  })
})
