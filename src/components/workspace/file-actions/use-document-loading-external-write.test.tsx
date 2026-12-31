// @vitest-environment happy-dom
// 39A: a write from outside lands after the note was read and before it reaches the editor. The
// watcher only reloads open buffers, so the load itself must not publish what it read before.
import { act, cleanup, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { TreeItem } from "@/lib/storage"
import { useDocStore } from "../use-doc-store"
import { useTabsStore } from "../use-tabs-store"
import { useVaultStore } from "../use-vault-store"
import { useVaultWatcher } from "../vault/use-vault-watcher"
import { useDocumentLoading } from "./use-document-loading"

const listeners = new Map<string, (event: { payload: unknown }) => void>()
const disk = new Map<string, { content: string; revision: string }>()
const readDraft = vi.fn()
/** Set by a test to delay the answer of a note read after the disk has been read. */
let answerNote: Promise<void> | null = null

vi.mock("@tauri-apps/api/event", () => ({
  listen: async (name: string, handler: (event: { payload: unknown }) => void) => {
    listeners.set(name, handler)
    return () => listeners.delete(name)
  },
}))
vi.mock("@/lib/recovery-drafts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/recovery-drafts")>()),
  readRecoveryDraft: (...args: unknown[]) => readDraft(...args),
}))
vi.mock("@/lib/storage", async (importOriginal) => {
  const read = async (_vault: string, id: string) => {
    const note = disk.get(id)!
    await answerNote
    return { ...note, source: note.content }
  }
  return {
    ...(await importOriginal<typeof import("@/lib/storage")>()),
    startVaultWatcher: async () => {},
    stopVaultWatcher: async () => {},
    readNote: read,
    openNote: async (vault: string, id: string) => ({
      note: await read(vault, id),
      metadata: { word_count: 1 },
      properties: { hasFrontmatter: false, properties: [], customProperties: [] },
    }),
  }
})

const tree: TreeItem[] = [
  { id: "n1", path: "/v/One.md", name: "One", type: "file" },
  { id: "n2", path: "/v/Two.md", name: "Two", type: "file" },
  { id: "canvas:/v/One.canvas", path: "/v/One.canvas", name: "One", type: "canvas" },
]
const refreshTreePaths = vi.fn(async () => tree)

function setup() {
  return renderHook(() => {
    useVaultWatcher({
      vault: "/v",
      desktop: true,
      windowLabel: "main",
      ownsWatcher: false,
      switchRef: { current: { requestId: 1 } } as never,
      refreshTree: async () => tree,
      refreshTreePaths,
      onExternalChangeRef: { current: undefined },
      onPathsMovedRef: { current: undefined },
    })
    return useDocumentLoading({
      vault: "/v",
      treeItems: tree,
      loadCanvas: vi.fn(),
      loadSketch: vi.fn(),
      setPendingRenameId: vi.fn(),
      backendGeneration: 1,
      windowLabel: "main",
      autosave: { enqueueImmediate: vi.fn() } as never,
      autosaveKey: (id: string) => id as never,
      handleApplyMutation: vi.fn(),
      handleContentChange: vi.fn(),
      handleContentDirty: vi.fn(),
      releaseUnusedDocumentBuffers: vi.fn().mockResolvedValue(undefined),
      recoveryScope: { vault: "/v", generation: 1 } as never,
    })
  })
}

/** The first draft read of `n1` waits until the test lets it go. */
function holdDraftRead() {
  let release!: () => void
  const gate = new Promise<void>((resolve) => (release = resolve))
  let held = false
  readDraft.mockImplementation(async (id: string) => {
    if (id === "n1" && !held) {
      held = true
      await gate
    }
    return null
  })
  return { release, reached: () => vi.waitFor(() => expect(held).toBe(true)) }
}

/** Another program saves the note and the watcher processes the batch. */
async function writeOutside() {
  disk.set("n1", { content: "v2\n", revision: "r2" })
  listeners.get("vault-file-changed")!({ payload: { kind: "modify", path: "/v/One.md" } })
  await vi.waitFor(() => expect(refreshTreePaths).toHaveBeenCalled())
}

beforeEach(() => {
  useDocStore.getState().clearDocs()
  useTabsStore.setState({ tabs: [], activeTabKey: null } as never)
  useVaultStore.setState({ vault: "/v", backendGeneration: 1 })
  listeners.clear()
  refreshTreePaths.mockClear()
  readDraft.mockReset().mockResolvedValue(null)
  answerNote = null
  disk.clear()
  disk.set("n1", { content: "v1\n", revision: "r1" })
  disk.set("n2", { content: "two\n", revision: "r" })
})
afterEach(cleanup)

describe("an external write during a load", () => {
  it("does not publish the text read before it", async () => {
    const draft = holdDraftRead()
    const { result } = setup()
    const load = result.current.loadDoc("n1", "One")
    await draft.reached()
    await act(writeOutside)
    draft.release()
    const doc = await load
    expect(doc.content).toBe("v2\n")
    expect(useDocStore.getState().openDocs.n1).toMatchObject({
      content: "v2\n",
      source: "v2\n",
      revision: "r2",
    })
  })

  it("leaves no stale buffer behind a superseded selection", async () => {
    const draft = holdDraftRead()
    const { result } = setup()
    const first = result.current.handleSelect("n1")
    await draft.reached()
    await act(() => result.current.handleSelect("n2"))
    await act(writeOutside)
    draft.release()
    await act(() => first)
    expect(useTabsStore.getState().tabs.map((tab) => tab.fileId)).toEqual(["n2"])
    expect(useDocStore.getState().openDocs.n1?.content ?? "v2\n").toBe("v2\n")
  })

  it("reads the note layer of a canvas again", async () => {
    let release!: () => void
    answerNote = new Promise<void>((resolve) => (release = resolve))
    const { result } = setup()
    const load = result.current.loadDoc("canvas:/v/One.canvas", "One")
    await act(writeOutside)
    release()
    expect(await load).toMatchObject({ content: "v2\n", revision: "r2" })
  })
})
