// @vitest-environment happy-dom
// The card of a found draft says that the file changed after the draft only when that is known: the
// draft carries the revision of the file it was written over, and the file has another one now.
import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import i18n from "@/lib/i18n"
import * as storage from "@/lib/storage"
import * as recoveryDrafts from "@/lib/recovery-drafts"
import {
  clearSourceRewriteSnapshots,
  pendingSourceRewriteSnapshot,
} from "../autosave/source-rewrite"
import { NoteNotices } from "../note-notices/note-notices"
import { useNoteNoticesStore } from "../note-notices/use-note-notices-store"
import { useDocStore, type Document } from "../use-doc-store"
import { offerFoundDraft } from "./found-draft"
import { useMarkdownAutosave } from "./use-markdown-autosave"

const autosave = { enqueueImmediate: vi.fn() }
const offer = (baseRevision?: string) =>
  offerFoundDraft({
    fileId: "n1",
    path: "/v/N.md",
    found: { content: "draft", savedAt: 1, id: "n1", contentHash: "h", baseRevision },
    autosave: autosave as never,
    autosaveKey: (id: string) => ({ generation: 1, kind: "markdown", documentId: id }) as never,
    backendGeneration: 1,
    recoveryScope: { vault: "/v", generation: 1 },
  })
const card = () => {
  render(<NoteNotices document={{ id: "n1", path: "/v/N.md" }} warningKey={null} />)
  return screen.getByTestId("note-notice-draft")
}

beforeEach(async () => {
  await i18n.changeLanguage("en")
  useNoteNoticesStore.setState(useNoteNoticesStore.getInitialState())
  useDocStore.setState(useDocStore.getInitialState())
  useDocStore.getState().setDoc("n1", {
    id: "n1",
    path: "/v/N.md",
    content: "disk",
    revision: "r2",
  } as Document)
})
afterEach(() => {
  cleanup()
  clearSourceRewriteSnapshots()
  vi.restoreAllMocks()
})

describe("the card of a found draft", () => {
  it("says that the file changed, and that its text stays in the history", () => {
    offer("r1")
    expect(card().textContent).toContain(i18n.t("noteNotices.draftChangedDescription"))
    expect(i18n.t("noteNotices.draftChangedDescription")).toMatch(/changed.*history/iu)
  })

  it.each([
    ["the file is the one the draft was written over", "r2"],
    ["the draft does not say what it was written over", undefined],
  ])("claims nothing when %s", (_, baseRevision) => {
    offer(baseRevision)
    const shown = card()
    expect(shown.textContent).toContain(i18n.t("noteNotices.draftDescription"))
    expect(shown.textContent).not.toContain(i18n.t("noteNotices.draftChangedDescription"))
  })

  it("keeps the file it replaces in the history when the draft is taken", () => {
    vi.spyOn(recoveryDrafts, "adoptRecoveryDraft").mockImplementation(() => {})
    offer("r1")
    card()
    fireEvent.click(screen.getByRole("button", { name: i18n.t("noteNotices.draftRestore") }))
    // The save carries this request, and the backend takes that version even with history off.
    expect(pendingSourceRewriteSnapshot("n1")).not.toBeNull()
    expect(autosave.enqueueImmediate).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ content: "draft", expectedRevision: "r2" }),
    )
  })
})

describe("the revision a draft is written with", () => {
  it("is the file's, and follows a save that leaves newer text in the draft", async () => {
    const schedule = vi.spyOn(recoveryDrafts, "scheduleRecoveryDraft").mockImplementation(() => {})
    const rebase = vi.spyOn(recoveryDrafts, "rebaseRecoveryDraft").mockImplementation(() => {})
    vi.spyOn(storage, "writeNote").mockResolvedValue({
      path: "/v/N.md",
      revision: "r3",
      indexState: "healthy",
      warnings: [],
    })
    vi.spyOn(storage, "getNoteProperties").mockResolvedValue({
      hasFrontmatter: false,
      properties: [],
      customProperties: [],
    })
    const { result } = renderHook(() =>
      useMarkdownAutosave({
        vault: "/v",
        autosaveGeneration: 1,
        backendGeneration: 1,
        windowLabel: "main",
        applyMutationResult: vi.fn(),
      }),
    )
    act(() => result.current.handleContentChange("n1", "typed"))
    expect(schedule.mock.lastCall?.[5]).toBe("r2")
    await act(async () => {
      await result.current.autosave.flush(result.current.autosaveKey("n1"))
    })
    expect(rebase).toHaveBeenCalledWith("n1", "r3", "typed", expect.anything())
  })
})
