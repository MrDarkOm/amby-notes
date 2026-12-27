// @vitest-environment happy-dom
// When the system trash refuses rows of a database, the message above it offers the archive, as the tree
// and the note do, and the rows are read again afterwards.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import i18n from "@/lib/i18n"
import type { DatabaseRow, DatabaseSummary } from "@/lib/storage"
import type { DatabaseHostSession } from "./database-store"

const storage = vi.hoisted(() => ({
  listRecoveryIssues: vi.fn(),
  getDatabaseHistoryStatus: vi.fn(async () => ({ canUndo: false, canRedo: false })),
  getDatabaseView: vi.fn(async () => ({ revision: "doc-1", configJson: "{}" })),
  listDatabases: vi.fn(async () => []),
  queryDatabase: vi.fn(),
  getDatabaseNoteContext: vi.fn(async () => null),
  resolveRecordReferences: vi.fn(async () => ({ references: [] })),
}))
const query = vi.hoisted(() => ({ host: null as unknown }))

vi.mock("@/lib/storage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/storage")>()),
  ...storage,
}))
const reload = vi.hoisted(() => vi.fn(async () => {}))
vi.mock("./use-database-query", () => ({
  useDatabaseQuery: () => ({
    host: query.host,
    loadNextPage: vi.fn(async () => {}),
    retry: reload,
  }),
}))

import { useVaultStore } from "../use-vault-store"
import { useDatabaseStore } from "./database-store"
import { DatabaseWorkspace } from "./database-workspace"
import { refusalError } from "../file-actions/delete-refusal"
import { resetRecoveryHold } from "./recovery-hold"

const DB = "01J00000000000000000000010"
const VIEW = "01J00000000000000000000011"

const database: DatabaseSummary = {
  databaseId: DB,
  title: "Tasks",
  icon: null,
  attachedNoteId: null,
  manifestRevision: "m",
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
  views: [{ viewId: VIEW, title: "All tasks", layout: "table", revision: "r", groupField: null }],
  templates: [],
  diagnostics: [],
}
const row: DatabaseRow = {
  noteId: "n1",
  title: "Write report",
  relativePath: "Write report.md",
  parentNoteId: null,
  depth: 0,
  categoryPath: [],
  valuesJson: "{}",
  rowRevision: "rev",
}
beforeEach(async () => {
  await i18n.changeLanguage("en")
  resetRecoveryHold()
  storage.listRecoveryIssues.mockResolvedValue([])
  useVaultStore.setState({ vault: "/vault" })
  useDatabaseStore.getState().reset(1)
  useDatabaseStore.getState().setRuntime({ enabled: true, vaultGeneration: 1, projection: null })
  useDatabaseStore.getState().setCatalog([database])
  query.host = {
    key: "k",
    kind: "tab",
    databaseId: DB,
    viewId: VIEW,
    status: "ready",
    loadedInvalidationSeq: 0,
    rows: [row],
    projection: null,
    diagnostics: [],
    error: null,
    nextCursor: null,
    totalCount: 1,
  } satisfies DatabaseHostSession
})
afterEach(() => {
  cleanup()
  useDatabaseStore.getState().reset(null)
  useVaultStore.setState({ vault: null })
  vi.clearAllMocks()
})

const archiveButton = () => screen.queryByRole("button", { name: i18n.t("workspace.archive") })
const retryArchive = vi.fn(async () => undefined)
const trashRefusal = () =>
  refusalError({
    archive: false,
    titleKey: "workspace.deleteManyFailed",
    params: { failed: 1, total: 1 },
    lineKey: "operationErrors.trashUnavailable",
    retryArchive,
  })

const page = () =>
  render(
    <DatabaseWorkspace
      databaseId={DB}
      title="Tasks"
      onOpenInNewTab={() => {}}
      rowActions={{
        favorites: new Set<string>(),
        onDelete: vi.fn(async () => {
          throw trashRefusal()
        }),
        onDeleteMany: vi.fn(async () => {
          throw trashRefusal()
        }),
      }}
    />,
  )

async function offered() {
  const button = await screen.findByRole("button", { name: i18n.t("workspace.archive") })
  expect(screen.getByTestId("database-notice").textContent).toContain(
    i18n.t("operationErrors.trashUnavailable"),
  )
  const before = reload.mock.calls.length
  await act(async () => void fireEvent.click(button))
  expect(retryArchive).toHaveBeenCalledTimes(1)
  expect(reload.mock.calls.length).toBeGreaterThan(before)
  expect(archiveButton()).toBeNull()
  expect(screen.queryByTestId("database-notice")).toBeNull()
}

describe("a trash that refused rows of a database", () => {
  it("offers the archive above the database for ticked rows", async () => {
    page()
    fireEvent.click(
      await screen.findByRole("checkbox", { name: i18n.t("databaseRowMenu.selectRow") }),
    )
    const bar = screen.getByRole("toolbar", {
      name: i18n.t("databaseRowMenu.selected", { count: 1 }),
    })
    await act(
      async () =>
        void fireEvent.click(
          within(bar).getByRole("button", { name: i18n.t("databaseRowMenu.delete") }),
        ),
    )
    await offered()
  })

  it("offers it for one row of its menu", async () => {
    page()
    fireEvent.click(await screen.findByRole("button", { name: i18n.t("databaseRowMenu.grab") }))
    await act(
      async () =>
        void fireEvent.click(
          screen.getByRole("button", { name: i18n.t("databaseRowMenu.delete") }),
        ),
    )
    await offered()
  })
})
