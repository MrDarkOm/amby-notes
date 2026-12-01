// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import i18n from "@/lib/i18n"
import type { DatabaseHostSession } from "./database-store"
import type { DatabaseRow, DatabaseSummary } from "@/lib/storage"

const storage = vi.hoisted(() => ({
  getDatabaseHistoryStatus: vi.fn(async () => ({ canUndo: false, canRedo: false })),
  getDatabaseView: vi.fn(async () => ({ revision: "doc-1", configJson: "{}" })),
  updateDatabaseViewConfig: vi.fn(),
  renameDatabase: vi.fn(),
  createDatabaseRow: vi.fn(),
  listDatabases: vi.fn(async () => []),
}))
const query = vi.hoisted(() => ({ host: null as unknown, retry: vi.fn(async () => {}) }))

vi.mock("@/lib/storage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/storage")>()),
  ...storage,
}))
vi.mock("./use-database-query", () => ({
  useDatabaseQuery: () => ({
    host: query.host,
    loadNextPage: vi.fn(async () => {}),
    retry: query.retry,
  }),
}))

import { useDatabaseStore } from "./database-store"
import { DatabaseWorkspace } from "./database-workspace"

const DB = "01J00000000000000000000010"
const TABLE_VIEW = "01J00000000000000000000011"
const view = (viewId: string, title: string, layout: string) => ({
  viewId,
  title,
  layout,
  revision: "r",
  groupField: null,
})
const database = {
  databaseId: DB,
  title: "Tasks",
  icon: null,
  attachedNoteId: null,
  manifestRevision: "manifest-1",
  locked: false,
  properties: [
    {
      propertyId: "01J00000000000000000000020",
      name: "Notes",
      propertyType: "text",
      configJson: "{}",
      options: [],
    },
  ],
  views: [view(TABLE_VIEW, "Only view", "table")],
  templates: [],
  diagnostics: [],
} as unknown as DatabaseSummary

const catalog = { views: [] as DatabaseSummary["views"] }

const row = (noteId: string, title: string) =>
  ({
    noteId,
    title,
    relativePath: `${title}.md`,
    parentNoteId: null,
    depth: 0,
    categoryPath: [],
    valuesJson: "{}",
    rowRevision: "rev",
  }) as DatabaseRow

function setup(layout: string) {
  catalog.views = [view(TABLE_VIEW, "Only view", layout)]
  useDatabaseStore.getState().reset(1)
  useDatabaseStore.getState().setRuntime({ enabled: true, vaultGeneration: 1, projection: null })
  useDatabaseStore.getState().setCatalog([{ ...database, views: catalog.views }])
  query.host = {
    key: "k",
    kind: "tab",
    databaseId: DB,
    viewId: TABLE_VIEW,
    status: "ready",
    loadedInvalidationSeq: 0,
    rows: [row("n1", "Write report"), row("n2", "Plan trip")],
    projection: null,
    diagnostics: [],
    error: null,
    nextCursor: null,
    totalCount: 2,
  } satisfies DatabaseHostSession
}

describe("the add-a-page button of each layout starts from the default template", () => {
  beforeEach(() => {
    // The gallery grid is virtualized: without a laid-out scroller it shows nothing.
    Object.defineProperty(HTMLElement.prototype, "offsetWidth", { configurable: true, value: 800 })
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", { configurable: true, value: 600 })
    Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, value: 800 })
  })
  afterEach(() => {
    cleanup()
    for (const key of ["offsetWidth", "offsetHeight", "clientWidth"]) {
      Reflect.deleteProperty(HTMLElement.prototype, key)
    }
    useDatabaseStore.getState().reset(null)
    vi.clearAllMocks()
  })

  it.each(["table", "list", "gallery", "board"])("%s", async (layout) => {
    setup(layout)
    storage.createDatabaseRow.mockResolvedValue({ noteId: "n3", warnings: [] })
    render(<DatabaseWorkspace databaseId={DB} title="Tasks" onOpenInNewTab={() => {}} />)
    await screen.findByText("Write report")
    // The view's own button sits below the toolbar's.
    const buttons = screen.getAllByRole("button", { name: i18n.t("databaseWorkspace.newPage") })
    fireEvent.click(buttons[buttons.length - 1])
    const titleField = await screen.findByRole("textbox", {
      name: i18n.t("databaseWorkspace.pageTitle"),
    })
    fireEvent.change(titleField, { target: { value: "Buy milk" } })
    fireEvent.keyDown(titleField, { key: "Enter" })
    await waitFor(() =>
      expect(storage.createDatabaseRow).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Buy milk", template: { kind: "default" } }),
      ),
    )
  })
})
