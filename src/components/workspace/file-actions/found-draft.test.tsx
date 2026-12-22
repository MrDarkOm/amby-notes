// @vitest-environment happy-dom
import { act, cleanup, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"

const events = vi.hoisted(() => ({
  handlers: new Map<string, (event: { payload: unknown }) => void>(),
}))
vi.mock("@tauri-apps/api/event", () => ({
  emit: vi.fn(async () => {}),
  listen: vi.fn(async (name: string, handler: (event: { payload: unknown }) => void) => {
    events.handlers.set(name, handler)
    return () => events.handlers.delete(name)
  }),
}))
vi.mock("@/lib/storage", async (original) => ({
  ...(await original<typeof import("@/lib/storage")>()),
  isTauri: () => true,
}))
vi.mock("@/lib/recovery-drafts", async (original) => ({
  ...(await original<typeof import("@/lib/recovery-drafts")>()),
  readLeftRecoveryDraft: vi.fn(),
  discardRecoveryDraft: vi.fn(async () => {}),
  adoptRecoveryDraft: vi.fn(),
}))

import {
  adoptRecoveryDraft,
  discardRecoveryDraft,
  readLeftRecoveryDraft,
} from "@/lib/recovery-drafts"
import { useNoteNoticesStore } from "../note-notices/use-note-notices-store"
import { useDocStore, type Document } from "../use-doc-store"
import { useLeftDrafts } from "./found-draft"

const scope = { vault: "/v", generation: 1 }
const found = { content: "from window two", savedAt: 1, id: "n1", contentHash: "h" }
const autosave = {
  flush: vi.fn(async () => useDocStore.getState().markSaved("n1")),
  inspect: () => null,
  enqueueImmediate: vi.fn(),
}
const offer = () => useNoteNoticesStore.getState().draftOffers.n1
const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 5))))
async function windowTwoCloses(vault = "/v") {
  events.handlers.get("amby:recovery-draft-left")!({ payload: { vault, ids: ["n1"] } })
  await settle()
}

beforeEach(async () => {
  vi.clearAllMocks()
  vi.mocked(readLeftRecoveryDraft).mockResolvedValue(found)
  useDocStore.setState(useDocStore.getInitialState())
  useNoteNoticesStore.setState({ draftOffers: {} })
  useDocStore
    .getState()
    .setDoc("n1", { id: "n1", path: "/v/N.md", content: "disk", revision: "r1" } as Document)
  const context = {
    autosave,
    autosaveKey: (documentId: string) => ({ generation: 1, kind: "markdown", documentId }),
    backendGeneration: 1,
    recoveryScope: scope,
  }
  renderHook(() => useLeftDrafts(context as never))
  await settle()
})
afterEach(cleanup)

it("offers the draft in the note that is already open, and accepting saves it", async () => {
  await windowTwoCloses()
  expect(offer()).toBeTruthy()
  act(() => offer().accept())
  expect(adoptRecoveryDraft).toHaveBeenCalledWith("n1", found, scope)
  expect(useDocStore.getState().openDocs.n1.content).toBe("from window two")
  expect(autosave.enqueueImmediate).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ content: "from window two", expectedRevision: "r1" }),
  )
})

it("removes exactly this draft when the person declines it", async () => {
  await windowTwoCloses()
  act(() => offer().reject())
  expect(discardRecoveryDraft).toHaveBeenCalledWith("n1", scope, found)
  expect(useDocStore.getState().openDocs.n1.content).toBe("disk")
})

it("saves the text of this window before it offers the draft", async () => {
  act(() => useDocStore.getState().markUnsaved("n1"))
  await windowTwoCloses()
  expect(autosave.flush).toHaveBeenCalled()
  expect(offer()).toBeTruthy()
})

it("waits while this window has a conflict of its own, then offers the draft", async () => {
  act(() => useDocStore.getState().setExternalConflict({ fileId: "n1" } as never))
  await windowTwoCloses()
  expect(offer()).toBeUndefined()
  act(() => useDocStore.getState().clearExternalConflict("n1"))
  await settle()
  expect(offer()).toBeTruthy()
})

it("waits while the text of this window cannot be saved", async () => {
  autosave.flush.mockRejectedValueOnce(new Error("disk full"))
  act(() => useDocStore.getState().markUnsaved("n1"))
  await windowTwoCloses()
  expect(offer()).toBeUndefined()
  act(() => useDocStore.getState().markSaved("n1"))
  await settle()
  expect(offer()).toBeTruthy()
})

it("ignores another vault and drops a draft that says the same as the note", async () => {
  await windowTwoCloses("/other")
  expect(readLeftRecoveryDraft).not.toHaveBeenCalled()
  vi.mocked(readLeftRecoveryDraft).mockResolvedValue({ ...found, content: "disk" })
  await windowTwoCloses()
  expect(offer()).toBeUndefined()
  expect(discardRecoveryDraft).toHaveBeenCalled()
})
