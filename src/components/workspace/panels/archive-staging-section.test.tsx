// @vitest-environment happy-dom
// The recovered staging files that the Recovery area of the archive panel lists. They may hold the
// only copy of a text: "Restore as a copy" never replaces anything and keeps the entry; "Delete" is
// the one removal and asks first.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import i18n from "@/lib/i18n"
import { confirm } from "@/lib/confirm"
import {
  deleteStagingRecovery,
  listStagingRecovery,
  restoreStagingRecoveryCopy,
  type StagingRecoveryEntry,
} from "@/lib/storage"
import { stagingTitle } from "./staging-title"
import { ArchiveStagingSection } from "./archive-staging-section"

vi.mock("@/lib/storage", () => ({
  listStagingRecovery: vi.fn(),
  restoreStagingRecoveryCopy: vi.fn(),
  deleteStagingRecovery: vi.fn(),
  isTauri: () => false,
}))
vi.mock("@/lib/confirm", () => ({ confirm: vi.fn() }))

const text: StagingRecoveryEntry = {
  id: "01ARZ3NDEKTSV4RRFFQ69G5FAV",
  originalPath: "Notes/.a.md.amby-tmp-12-3",
  fileName: ".a.md.amby-tmp-12-3",
  recoveredAtMs: Date.UTC(2026, 11, 1, 10, 30),
  sizeBytes: 1500,
  preview: "The only copy",
}
const binary: StagingRecoveryEntry = {
  id: "01ARZ3NDEKTSV4RRFFQ69G5FAW",
  originalPath: null,
  fileName: ".b.png.amby-tmp-1-1",
  recoveredAtMs: Date.UTC(2026, 11, 2, 10, 30),
  sizeBytes: 12,
  preview: null,
}

beforeEach(async () => {
  await i18n.changeLanguage("en")
  vi.mocked(listStagingRecovery).mockResolvedValue([text, binary])
  vi.mocked(confirm).mockResolvedValue(true)
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe("stagingTitle", () => {
  it("names the target the staging file stood for", () => {
    expect(stagingTitle(text)).toBe("a.md")
    expect(stagingTitle(binary)).toBe("b.png")
  })
})

describe("ArchiveStagingSection", () => {
  it("lists origin, size and a text preview, and says when there is none", async () => {
    render(<ArchiveStagingSection query="" />)
    const rows = await screen.findAllByTestId("archive-staging-row")
    expect(rows).toHaveLength(2)
    expect(rows[0].textContent).toContain("a.md")
    expect(rows[0].textContent).toContain("Notes")
    expect(rows[0].textContent).toContain("1.5 KB")
    expect(rows[0].textContent).toContain("The only copy")
    expect(rows[1].textContent).toContain("Original place unknown")
    expect(rows[1].textContent).toContain("No text preview")
  })

  it("shows nothing when there is nothing recovered", async () => {
    vi.mocked(listStagingRecovery).mockResolvedValue([])
    render(<ArchiveStagingSection query="" />)
    await waitFor(() => expect(listStagingRecovery).toHaveBeenCalled())
    expect(screen.queryByTestId("archive-staging-section")).toBeNull()
  })

  it("filters by the panel search", async () => {
    render(<ArchiveStagingSection query="b.png" />)
    expect(await screen.findAllByTestId("archive-staging-row")).toHaveLength(1)
  })

  it("restores a copy, names the new path and keeps the entry", async () => {
    vi.mocked(restoreStagingRecoveryCopy).mockResolvedValue("Notes/a (recovered).md")
    render(<ArchiveStagingSection query="" />)
    fireEvent.click(await screen.findByRole("button", { name: "Restore “a.md” as a copy" }))
    expect((await screen.findByTestId("archive-staging-result")).textContent).toContain(
      "Notes/a (recovered).md",
    )
    expect(restoreStagingRecoveryCopy).toHaveBeenCalledWith(text.id)
    expect(deleteStagingRecovery).not.toHaveBeenCalled()
    expect(screen.getAllByTestId("archive-staging-row")).toHaveLength(2)
  })

  it("shows a plain error, not the raw text, when the copy fails", async () => {
    vi.mocked(restoreStagingRecoveryCopy).mockRejectedValue(new Error("EACCES /secret/path"))
    render(<ArchiveStagingSection query="" />)
    fireEvent.click(await screen.findByRole("button", { name: "Restore “a.md” as a copy" }))
    const result = await screen.findByTestId("archive-staging-result")
    expect(result.textContent).toContain("Could not save a copy")
    expect(result.textContent).not.toContain("EACCES")
  })

  it("deletes only after a confirmation, then reloads the list", async () => {
    vi.mocked(deleteStagingRecovery).mockResolvedValue()
    render(<ArchiveStagingSection query="" />)
    vi.mocked(listStagingRecovery).mockResolvedValue([binary])
    fireEvent.click(await screen.findByRole("button", { name: "Delete “a.md”" }))
    await waitFor(() => expect(deleteStagingRecovery).toHaveBeenCalledWith(text.id))
    expect(vi.mocked(confirm).mock.calls[0][0].destructive).toBe(true)
    await waitFor(() => expect(screen.getAllByTestId("archive-staging-row")).toHaveLength(1))
  })

  it("keeps the entry when the confirmation is declined", async () => {
    vi.mocked(confirm).mockResolvedValue(false)
    render(<ArchiveStagingSection query="" />)
    fireEvent.click(await screen.findByRole("button", { name: "Delete “a.md”" }))
    await waitFor(() => expect(confirm).toHaveBeenCalled())
    expect(deleteStagingRecovery).not.toHaveBeenCalled()
    expect(screen.getAllByTestId("archive-staging-row")).toHaveLength(2)
  })
})
