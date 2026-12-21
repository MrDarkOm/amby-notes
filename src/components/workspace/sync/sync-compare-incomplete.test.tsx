// @vitest-environment happy-dom
// Card 50, appendix Г, Г23: the comparison window of a conflict whose set stops being a complete set
// while the window is open (the person edited or removed a file of the set, a sync pass replaced one,
// another computer resolved it). The store lists complete sets only, so the port answers
// `conflict_not_found`. Nothing is written, nothing is said as done, the window stays usable and the
// person can close it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { useSyncNoticesStore } from "./use-sync-notices-store"
import { useVaultStore } from "../use-vault-store"
import { useDocStore } from "../use-doc-store"
import { useNoticeJournalStore } from "@/lib/notices/use-notice-journal-store"
import i18n from "@/lib/i18n"
import { SyncPortError } from "@/lib/sync/sync-port"
import { createFakePort } from "./fake-sync-port"
import { LazySyncCompareDialog } from "./lazy-sync-compare-dialog"

const conflict = {
  id: "0123456789ab",
  kind: "bothEdited",
  originalPath: "Заметки/идея.md",
  copyPath: ".amby/conflicts/0123456789ab/other.md",
  createdMs: 1_760_000_000_000,
}

const MINE = "# Идея\n\nобщий абзац\n\nмой второй абзац\n"
const OTHER = "# Идея\n\nобщий абзац\n\nих второй абзац\n"
const GONE = /Этого конфликта уже нет в списке/

async function open(overrides: Parameters<typeof createFakePort>[0] = {}) {
  const port = createFakePort({
    readConflictVersions: async () => ({ original: MINE, copy: OTHER, stamp: "stamp-1" }),
    ...overrides,
  })
  const onClose = vi.fn()
  render(<LazySyncCompareDialog port={port} conflict={conflict} vault="/vault" onClose={onClose} />)
  const dialog = await screen.findByRole("dialog")
  await waitFor(() => expect(within(dialog).getAllByTestId("compare-hunk").length).toBe(1))
  return { port, onClose, dialog }
}

function expectNothingSaid() {
  expect(useSyncNoticesStore.getState().outcomes).toEqual([])
  expect(useNoticeJournalStore.getState().entries).toEqual([])
}

beforeEach(async () => {
  await i18n.changeLanguage("ru")
  useVaultStore.setState({ vault: "/vault" })
  useDocStore.setState({ openDocs: {} })
  useSyncNoticesStore.setState(useSyncNoticesStore.getInitialState())
  useNoticeJournalStore.setState(useNoticeJournalStore.getInitialState())
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe("a set that stops being complete while the comparison is open", () => {
  it.each([
    ["Оставить версию в заметке", "resolveConflict"],
    ["Взять вторую версию", "resolveConflict"],
  ] as const)(
    "“%s” says the conflict is gone, closes nothing and records nothing",
    async (label, call) => {
      const { port, onClose, dialog } = await open({
        resolveConflict: async () => {
          throw new SyncPortError("conflict_not_found")
        },
      })
      fireEvent.click(within(dialog).getByRole("button", { name: label }))
      expect((await within(dialog).findByRole("alert")).textContent).toMatch(GONE)
      expect(port[call]).toHaveBeenCalledTimes(1)
      expect(onClose).not.toHaveBeenCalled()
      expectNothingSaid()
      // The window is usable again: the buttons are enabled and the person can leave.
      expect(
        (within(dialog).getByRole("button", { name: label }) as HTMLButtonElement).disabled,
      ).toBe(false)
      fireEvent.keyDown(dialog, { key: "Escape" })
      await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
    },
  )

  it("an assembled text for a vanished set is refused without a record", async () => {
    const { port, onClose, dialog } = await open({
      resolveConflictWithText: async () => {
        throw new SyncPortError("conflict_not_found")
      },
    })
    fireEvent.click(within(dialog).getByRole("radio", { name: "Вторая" }))
    fireEvent.click(within(dialog).getByRole("button", { name: "Собрать из выбранного" }))
    expect((await within(dialog).findByRole("alert")).textContent).toMatch(GONE)
    expect(port.resolveConflictWithText).toHaveBeenCalledTimes(1)
    expect(onClose).not.toHaveBeenCalled()
    expectNothingSaid()
    // The choice the person made is still on screen: nothing was reset behind their back.
    expect(
      (within(dialog).getByRole("radio", { name: "Вторая" }) as HTMLInputElement).checked,
    ).toBe(true)
  })

  it("a set that is gone before the versions are read shows the load failure, not a half-drawn note", async () => {
    const port = createFakePort({
      readConflictVersions: async () => {
        throw new SyncPortError("conflict_not_found")
      },
    })
    const onClose = vi.fn()
    render(
      <LazySyncCompareDialog port={port} conflict={conflict} vault="/vault" onClose={onClose} />,
    )
    const dialog = await screen.findByRole("dialog")
    expect(await within(dialog).findByRole("alert")).toBeTruthy()
    expect(within(dialog).queryAllByTestId("compare-hunk")).toHaveLength(0)
    expect(port.readConflictVersions).toHaveBeenCalledTimes(1)
    expect(onClose).not.toHaveBeenCalled()
    expectNothingSaid()
  })

  it("a vanished set is not read again and again: the versions are read once", async () => {
    let reads = 0
    const { dialog } = await open({
      readConflictVersions: async () => {
        reads += 1
        return { original: MINE, copy: OTHER, stamp: `stamp-${reads}` }
      },
      resolveConflict: async () => {
        throw new SyncPortError("conflict_not_found")
      },
    })
    fireEvent.click(within(dialog).getByRole("button", { name: "Оставить версию в заметке" }))
    await within(dialog).findByRole("alert")
    fireEvent.click(within(dialog).getByRole("button", { name: "Оставить версию в заметке" }))
    await waitFor(() => expect(within(dialog).getByRole("alert").textContent).toMatch(GONE))
    expect(reads).toBe(1)
  })
})
