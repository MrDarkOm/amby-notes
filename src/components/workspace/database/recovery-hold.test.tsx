// @vitest-environment happy-dom
// A database that an unfinished recovery holds is read-only on screen too, and says why. The core
// refuses its writes; here nothing offers them (docs/notices.md, sections 2 and 3).
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import i18n from "@/lib/i18n"
import type { DatabaseRow, DatabaseSummary, RecoveryIssue } from "@/lib/storage"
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
vi.mock("./use-database-query", () => ({
  useDatabaseQuery: () => ({
    host: query.host,
    loadNextPage: vi.fn(async () => {}),
    retry: vi.fn(async () => {}),
  }),
}))

import { OPEN_PANEL_REQUEST_EVENT } from "../panel-navigation"
import { useVaultStore } from "../use-vault-store"
import { useDatabaseStore } from "./database-store"
import { DatabaseWorkspace } from "./database-workspace"
import { LinkedDatabase } from "./linked-database"
import { applyRecoveryIssues, resetRecoveryHold, useRecoveryHold } from "./recovery-hold"
import { useTreeMessageStore } from "../tree/use-tree-message-store"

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
const issue = (over: Partial<RecoveryIssue> = {}): RecoveryIssue => ({
  id: "j",
  kind: "blocking",
  operation: "relationValue",
  unreadable: false,
  databases: ["Another name"],
  databaseIds: [DB],
  allDatabases: false,
  location: ".amby/recovery/database_relations/op.json",
  savedAtMs: null,
  ...over,
})

const notice = () => screen.queryByTestId("database-recovery-hold")
const settingsButtons = () =>
  screen.queryAllByRole("button", { name: i18n.t("databaseWorkspace.settings") })
const newPage = () =>
  screen.queryByText(i18n.t("databaseWorkspace.newPageButton")) ??
  screen.queryByText(i18n.t("databaseWorkspace.newPage"))
const titleField = () =>
  screen.getByRole("textbox", { name: i18n.t("databaseWorkspace.renameTitle") }) as HTMLInputElement

beforeEach(async () => {
  await i18n.changeLanguage("en")
  resetRecoveryHold()
  storage.listRecoveryIssues.mockResolvedValue([issue()])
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

describe("a database page held by an unfinished recovery", () => {
  const page = (onToggleLock = vi.fn()) =>
    render(
      <DatabaseWorkspace
        databaseId={DB}
        title="Tasks"
        onOpenInNewTab={() => {}}
        onToggleLock={onToggleLock}
      />,
    )

  it("says it is read-only, leads to the archive and offers no edit", async () => {
    const opened = vi.fn()
    window.addEventListener(OPEN_PANEL_REQUEST_EVENT, opened)
    page()
    await waitFor(() => expect(notice()).not.toBeNull())
    expect(notice()!.textContent).toContain(i18n.t("databaseWorkspace.recoveryHold.unfinished"))
    expect(settingsButtons()).toHaveLength(0)
    expect(newPage()).toBeNull()
    fireEvent.focus(titleField())
    expect(titleField().readOnly).toBe(true)
    fireEvent.click(
      screen.getByRole("button", {
        name: i18n.t("notices.app.recoveryBlockedDatabases.openArchive"),
      }),
    )
    expect(opened).toHaveBeenCalledTimes(1)
    window.removeEventListener(OPEN_PANEL_REQUEST_EVENT, opened)
  })

  it("cannot be unlocked by the lock of its owner", async () => {
    const toggle = vi.fn()
    page(toggle)
    await waitFor(() => expect(notice()).not.toBeNull())
    const lock = screen.getByRole("button", { name: i18n.t("docEditor.editMode") })
    fireEvent.click(lock)
    expect((lock as HTMLButtonElement).disabled).toBe(true)
    expect(toggle).not.toHaveBeenCalled()
  })

  it("is held when the journal cannot be read", async () => {
    storage.listRecoveryIssues.mockResolvedValue([
      issue({ unreadable: true, databases: [], databaseIds: [], allDatabases: true }),
    ])
    page()
    await waitFor(() => expect(notice()).not.toBeNull())
    expect(notice()!.textContent).toContain(i18n.t("databaseWorkspace.recoveryHold.unreadable"))
  })

  it("is not held for another database of the same name, nor for a record set aside", async () => {
    storage.listRecoveryIssues.mockResolvedValue([
      issue({ databases: ["Tasks"], databaseIds: ["other"] }),
      issue({ id: "aside", kind: "setAside" }),
    ])
    page()
    await waitFor(() => expect(storage.listRecoveryIssues).toHaveBeenCalledWith("/vault"))
    await act(async () => {})
    expect(notice()).toBeNull()
    expect(newPage()).not.toBeNull()
  })

  it("is released without a restart when a retry leaves nothing", async () => {
    page()
    await waitFor(() => expect(notice()).not.toBeNull())
    act(() => applyRecoveryIssues("/vault", []))
    expect(notice()).toBeNull()
    expect(newPage()).not.toBeNull()
    fireEvent.focus(titleField())
    expect(titleField().readOnly).toBe(false)
  })
})

describe("a linked view of a held database inside a note", () => {
  it("says so and offers no new page", async () => {
    render(
      <LinkedDatabase
        block={{
          views: [
            { id: "v1", databaseId: DB, title: "Mine", layout: "table", config: {}, extra: {} },
          ],
          extra: {},
        }}
        noteId="page"
        editable
        onBlockChange={vi.fn()}
      />,
    )
    await screen.findByText("Write report")
    await waitFor(() => expect(notice()).not.toBeNull())
    expect(newPage()).toBeNull()
    act(() => applyRecoveryIssues("/vault", []))
    expect(notice()).toBeNull()
    expect(newPage()).not.toBeNull()
  })
})

describe("a list of holds that could not be read", () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())
  const later = () => act(() => vi.advanceTimersByTimeAsync(10 * 60_000))

  it("is asked again until it answers, and then no more", async () => {
    storage.listRecoveryIssues.mockRejectedValueOnce(new Error("busy"))
    const { result } = renderHook(() => useRecoveryHold(DB))
    await later()
    expect(result.current).toBe("unfinished")
    expect(storage.listRecoveryIssues).toHaveBeenCalledTimes(2)
  })

  it("is given up after a few attempts, and asked by the next view that opens", async () => {
    storage.listRecoveryIssues.mockRejectedValue(new Error("broken"))
    renderHook(() => useRecoveryHold(DB))
    await later()
    await later()
    expect(storage.listRecoveryIssues).toHaveBeenCalledTimes(4)
    storage.listRecoveryIssues.mockResolvedValue([issue()])
    const { result } = renderHook(() => useRecoveryHold(DB))
    await later()
    expect(result.current).toBe("unfinished")
    expect(storage.listRecoveryIssues).toHaveBeenCalledTimes(5)
  })

  it("is not asked again for a vault that was left", async () => {
    storage.listRecoveryIssues.mockRejectedValue(new Error("busy"))
    renderHook(() => useRecoveryHold(DB))
    await act(async () => {})
    act(() => useVaultStore.setState({ vault: null }))
    await later()
    expect(storage.listRecoveryIssues).toHaveBeenCalledTimes(1)
  })
})

describe("the refusal line under the tree", () => {
  const say = (lineKey: string) =>
    useTreeMessageStore
      .getState()
      .show({ id: "x", level: "warning", titleKey: "notices.tree.moveFailed", lineKey })
  const line = () => useTreeMessageStore.getState().message?.lineKey
  afterEach(() => useTreeMessageStore.getState().dismiss())

  it.each(["moveHeld", "deleteHeld", "layerHeld"])(
    "goes by itself once nothing is held (%s)",
    (key) => {
      applyRecoveryIssues("/vault", [issue()])
      say(`notices.tree.${key}`)
      applyRecoveryIssues("/vault", [issue()])
      expect(line()).toBe(`notices.tree.${key}`)
      applyRecoveryIssues("/vault", [issue({ kind: "setAside" })])
      expect(line()).toBeUndefined()
    },
  )

  it("stays when it has another reason", () => {
    applyRecoveryIssues("/vault", [issue()])
    say("notices.tree.moveNameTaken")
    applyRecoveryIssues("/vault", [])
    expect(line()).toBe("notices.tree.moveNameTaken")
  })
})
