// @vitest-environment happy-dom
// Operations that crash recovery left: what they hold, why, where their data is, and a safe retry.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import i18n from "@/lib/i18n"
import {
  listRecoveryIssues,
  openInExplorer,
  retryRecovery,
  type RecoveryIssue,
} from "@/lib/storage"
import { useAppNoticesStore } from "../notices/use-app-notices-store"
import { ArchiveRecoverySection } from "./archive-recovery-section"
import { recoveryHoldOf, resetRecoveryHold } from "../database/recovery-hold"

vi.mock("@/lib/storage", () => ({
  listRecoveryIssues: vi.fn(),
  retryRecovery: vi.fn(),
  openInExplorer: vi.fn(),
  isTauri: () => false,
}))

const issue = (over: Partial<RecoveryIssue>): RecoveryIssue => {
  const location = over.location ?? ".amby/recovery/database_relations/op.json"
  return {
    id: location,
    kind: "blocking",
    operation: "relationValue",
    unreadable: false,
    databases: ["Books", "People"],
    databaseIds: ["books", "people"],
    allDatabases: false,
    location,
    savedAtMs: Date.UTC(2026, 11, 1, 10, 30),
    ...over,
  }
}
const unreadable = issue({
  location: ".amby/recovery/database_relation_schemas/bad.json",
  operation: "relationProperty",
  unreadable: true,
  databases: [],
  databaseIds: [],
  allDatabases: true,
})
const aside = issue({
  location: ".amby/recovery/database_batches/quarantine/op.json",
  kind: "setAside",
  operation: "values",
  databases: [],
  databaseIds: [],
})
const show = (query = "") => render(<ArchiveRecoverySection vault="/vault" query={query} />)

beforeEach(async () => {
  await i18n.changeLanguage("en")
  vi.mocked(listRecoveryIssues).mockResolvedValue([issue({}), unreadable, aside])
})
afterEach(() => {
  cleanup()
  vi.resetAllMocks()
  useAppNoticesStore.getState().dismiss("recovery-blocked-databases")
})

describe("ArchiveRecoverySection", () => {
  it("shows nothing when nothing is left", async () => {
    vi.mocked(listRecoveryIssues).mockResolvedValue([])
    show()
    await waitFor(() => expect(listRecoveryIssues).toHaveBeenCalledWith("/vault"))
    expect(screen.queryByTestId("archive-recovery-section")).toBeNull()
  })

  it("tells blocked, unreadable and set-aside operations apart", async () => {
    show()
    const rows = await screen.findAllByTestId("archive-recovery-row")
    expect(rows).toHaveLength(3)
    expect(rows[0].textContent).toContain("Read-only: Books, People")
    expect(rows[0].textContent).toContain("not undone yet")
    expect(rows[0].textContent).toContain(".amby/recovery/database_relations/op.json")
    expect(rows[1].textContent).toContain("All databases are read-only")
    expect(rows[1].textContent).toContain("cannot be read")
    expect(rows[2].textContent).toContain("It blocks nothing")
    expect(screen.queryByRole("button", { name: /delete/i })).toBeNull()
  })

  it("filters by database name and shows the data in the file manager", async () => {
    show("people")
    expect(await screen.findAllByTestId("archive-recovery-row")).toHaveLength(1)
    fireEvent.click(screen.getByRole("button", { name: "Show the data: Change to linked rows" }))
    await waitFor(() =>
      expect(openInExplorer).toHaveBeenCalledWith(
        "/vault/.amby/recovery/database_relations/op.json",
      ),
    )
  })

  it("offers no retry when nothing is blocked", async () => {
    vi.mocked(listRecoveryIssues).mockResolvedValue([aside])
    show()
    await screen.findByTestId("archive-recovery-row")
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull()
  })

  it("a retry that succeeds clears the list and the notice", async () => {
    useAppNoticesStore.getState().post({
      id: "recovery-blocked-databases",
      level: "warning",
      titleKey: "notices.app.recoveryBlockedDatabases.title",
      lineKey: "notices.app.recoveryBlockedDatabases.line",
    })
    vi.mocked(retryRecovery).mockResolvedValue([])
    show()
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }))
    expect((await screen.findByRole("status")).textContent).toContain("can be edited again")
    expect(screen.queryAllByTestId("archive-recovery-row")).toHaveLength(0)
    expect(
      useAppNoticesStore.getState().notices.some((n) => n.id === "recovery-blocked-databases"),
    ).toBe(false)
  })

  it("a retry that does not help or fails keeps the rows and says the data is kept", async () => {
    vi.mocked(retryRecovery).mockResolvedValueOnce([issue({})])
    vi.mocked(retryRecovery).mockRejectedValueOnce(new Error("raw text"))
    show()
    const button = await screen.findByRole("button", { name: "Try again" })
    fireEvent.click(button)
    expect((await screen.findByRole("alert")).textContent).toContain("could not be finished")
    fireEvent.click(button)
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toContain("Could not run the recovery"),
    )
    expect(document.body.textContent).not.toContain("raw text")
    expect(screen.getAllByTestId("archive-recovery-row")).toHaveLength(1)
  })

  it("says when the list cannot be read", async () => {
    vi.mocked(listRecoveryIssues).mockRejectedValue(new Error("x"))
    show()
    expect((await screen.findByRole("alert")).textContent).toContain("Could not check")
  })

  it("releases the databases it held as soon as a retry leaves nothing, without a restart", async () => {
    resetRecoveryHold()
    vi.mocked(retryRecovery).mockResolvedValue([])
    show()
    await screen.findAllByTestId("archive-recovery-row")
    expect(recoveryHoldOf("books")).not.toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    await waitFor(() => expect(recoveryHoldOf("books")).toBeNull())
  })
})
