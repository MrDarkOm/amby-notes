// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest"
import { remapRecoveryDraft } from "@/lib/recovery-drafts"
import type { FsMutationResult } from "@/lib/storage"
import { useDocStore } from "../use-doc-store"
import { useTabsStore } from "../use-tabs-store"
import { useViewStateStore } from "../use-view-state-store"
import { applyMutationToWorkspace } from "./apply-mutation-result"

vi.mock("@/lib/recovery-drafts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/recovery-drafts")>()),
  remapRecoveryDraft: vi.fn().mockResolvedValue(undefined),
}))

describe("applyMutationToWorkspace recovery draft remapping", () => {
  const recoveryScope = { vault: "/v", generation: 1 }

  beforeEach(() => {
    vi.clearAllMocks()
    useDocStore.getState().clearDocs()
    useTabsStore.setState({ tabs: [], activeTabKey: "" })
    useViewStateStore.setState({
      activeLayers: {},
      primaryLayers: {},
      viewPositions: {},
      viewModes: {},
    })
  })

  it("remaps recovery drafts for a moved note including layer changes (Note.md -> Note/Note.md)", () => {
    const oldPath = "/v/Note.md"
    const newPath = "/v/Note/Note.md"
    useDocStore.getState().setDoc("note-1", {
      id: "note-1",
      title: "Note",
      content: "draft",
      created: "",
      modified: "",
      wordCount: 1,
      path: oldPath,
      source: "draft",
    })

    const result: FsMutationResult = {
      primaryId: "note-1",
      primaryPath: newPath,
      pathChanges: [{ oldPath, newPath }],
      deletedPaths: [],
    }

    applyMutationToWorkspace(
      {
        vault: "/v",
        recoveryScope,
        activeTabKey: "",
        patchTree: vi.fn().mockReturnValue(true),
        setTreeItems: vi.fn(),
        canvas: {
          autosave: {} as never,
          autosaveKey: (path: string) => path as never,
          discardDeleted: vi.fn(),
          fileRevisions: {} as never,
          setOpenCanvases: vi.fn(),
        },
        sketch: {
          autosave: {} as never,
          autosaveKey: (path: string) => path as never,
          discardDeleted: vi.fn(),
          fileRevisions: {} as never,
          setOpenSketches: vi.fn(),
        },
      },
      result,
    )

    expect(useDocStore.getState().openDocs["note-1"]?.path).toBe(newPath)
    expect(remapRecoveryDraft).toHaveBeenCalledWith(
      "note-1",
      "note-1",
      "markdown",
      newPath,
      recoveryScope,
    )
    expect(remapRecoveryDraft).toHaveBeenCalledWith(
      oldPath,
      newPath,
      "markdown",
      newPath,
      recoveryScope,
    )
  })
})
