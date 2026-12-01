// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from "vitest"
import {
  clearWorkspaceUndo,
  hasWorkspaceUndo,
  pushWorkspaceUndoAction,
  pushWorkspaceUndoRecords,
  recordRemovalForUndo,
  registerUndoApplier,
  undoFromJournal,
  undoLastWorkspaceAction,
} from "./undo-operation"

afterEach(() => {
  clearWorkspaceUndo()
})

describe("workspace undo stack", () => {
  it("runs recorded mutation undos in LIFO order and restores archived/moved items", async () => {
    const applied: string[] = []
    const unregister = registerUndoApplier(async (record) => {
      applied.push(record.kind)
      return { outcome: "restored" }
    })
    try {
      pushWorkspaceUndoRecords([
        {
          primaryId: null,
          primaryPath: "/v/B/Note.md",
          pathChanges: [],
          deletedPaths: [],
          undo: {
            kind: "move",
            sourcePath: "/v/A/Note.md",
            targetPath: "/v/B",
            primaryPath: "/v/B/Note.md",
            pathChanges: [],
            rewritten: [],
          },
        },
      ])
      pushWorkspaceUndoRecords([
        {
          primaryId: null,
          primaryPath: null,
          pathChanges: [],
          deletedPaths: ["/v/B/Note.md"],
          undo: {
            kind: "archive",
            sourcePath: "/v/B/Note.md",
            archiveId: "B/Note.md",
          },
        },
      ])
      expect(hasWorkspaceUndo()).toBe(true)

      await expect(undoLastWorkspaceAction()).resolves.toEqual({ outcome: "restored" })
      await expect(undoLastWorkspaceAction()).resolves.toEqual({ outcome: "restored" })
      expect(applied).toEqual(["archive", "move"])
      expect(hasWorkspaceUndo()).toBe(false)
    } finally {
      unregister()
    }
  })

  it("reports a deletion it cannot undo before reverting anything older", async () => {
    const restore = vi.fn()
    pushWorkspaceUndoAction(restore)
    recordRemovalForUndo(
      [{ primaryId: null, primaryPath: null, pathChanges: [], deletedPaths: ["/v/Folder"] }],
      false,
    )

    await expect(undoLastWorkspaceAction()).resolves.toEqual({
      outcome: "refused",
      key: "notices.journal.undoRemoved",
    })
    expect(restore).not.toHaveBeenCalled()
    await undoLastWorkspaceAction()
    expect(restore).toHaveBeenCalledTimes(1)
  })

  it("does not undo again what the journal already restored", async () => {
    const applier = vi.fn(async () => ({ outcome: "restored" as const }))
    const unregister = registerUndoApplier(applier)
    const record = {
      kind: "move" as const,
      sourcePath: "/v/A/Note.md",
      targetPath: "/v/B",
      primaryPath: "/v/B/Note.md",
      pathChanges: [],
      rewritten: [],
    }
    try {
      pushWorkspaceUndoRecords(
        [{ primaryId: null, primaryPath: null, pathChanges: [], deletedPaths: [], undo: record }],
        { kind: "movedWithLinks", subject: "one" },
      )
      await undoFromJournal({
        kind: "movedWithLinks",
        subject: "one",
        params: { undo: JSON.stringify(record) },
      } as unknown as Parameters<typeof undoFromJournal>[0])

      expect(applier).toHaveBeenCalledTimes(1)
      expect(hasWorkspaceUndo()).toBe(false)
    } finally {
      unregister()
    }
  })

  it("runs callback undo entries such as manual tree reorder", async () => {
    const restore = vi.fn()
    pushWorkspaceUndoAction(restore)
    expect(hasWorkspaceUndo()).toBe(true)
    await expect(undoLastWorkspaceAction()).resolves.toEqual({ outcome: "restored" })
    expect(restore).toHaveBeenCalledTimes(1)
    expect(hasWorkspaceUndo()).toBe(false)
  })
})
