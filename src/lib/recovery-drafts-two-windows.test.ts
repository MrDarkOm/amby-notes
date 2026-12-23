// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { RecoveryEntry } from "@/lib/bindings"

/** The rules of `crates/amby-core/src/recovery.rs`, shared by both windows like the real journal. */
const journal = vi.hoisted(() => ({ drafts: [] as RecoveryEntry[], clock: 0 }))
vi.mock("@/lib/bindings", () => {
  const ok = <T>(data: T) => Promise.resolve({ status: "ok" as const, data })
  const named = (id: string) => (entry: RecoveryEntry) => entry.id === id || entry.pathHint === id
  return {
    commands: {
      saveRecovery: (
        id: string,
        documentKind: string,
        pathHint: string,
        content: string,
        replaces: string | null,
      ) => {
        const entry = { id, documentKind, pathHint, content, contentHash: `h:${content}` }
        journal.drafts = journal.drafts.filter(
          (old) =>
            old.id !== id ||
            (old.contentHash !== replaces && old.contentHash !== entry.contentHash),
        )
        const saved = { ...entry, savedAtMs: ++journal.clock } as unknown as RecoveryEntry
        journal.drafts.push(saved)
        return ok(saved)
      },
      readRecovery: (id: string, except: string | null) =>
        ok(
          [...journal.drafts].reverse().find((d) => named(id)(d) && d.contentHash !== except) ??
            null,
        ),
      deleteRecovery: (id: string, hash: string | null) => {
        journal.drafts = journal.drafts.filter(
          (d) => !(named(id)(d) && (hash === null || d.contentHash === hash)),
        )
        return ok(null)
      },
    },
  }
})

const scope = { vault: "/v", generation: 1 }
const texts = () => journal.drafts.map((draft) => draft.content)
/** Each window has its own copy of the module, and so its own queue. */
async function openWindow() {
  vi.resetModules()
  return import("@/lib/recovery-drafts")
}

beforeEach(() => {
  journal.drafts = []
  vi.stubGlobal("__TAURI_INTERNALS__", {})
})
afterEach(() => vi.unstubAllGlobals())

async function closedWindowLeaves(text: string) {
  const two = await openWindow()
  await two.saveRecoveryDraft("n1", text, "markdown", "/v/N.md", scope)
  expect(two.draftsLeftByThisWindow()).toEqual([{ vault: "/v", ids: ["n1"] }])
}

it("keeps the text of a closed window while another window types and saves the note", async () => {
  const one = await openWindow()
  await closedWindowLeaves("typed in window two")

  await one.saveRecoveryDraft("n1", "one, first", "markdown", "/v/N.md", scope)
  await one.saveRecoveryDraft("n1", "one, second", "markdown", "/v/N.md", scope)
  expect(texts().sort()).toEqual(["one, second", "typed in window two"])

  // What a successful save does.
  await one.discardRecoveryDraft("n1", scope)
  await one.discardRecoveryDraft("/v/N.md", scope)
  expect(texts()).toEqual(["typed in window two"])
  expect(one.draftsLeftByThisWindow()).toEqual([])
  expect((await one.readLeftRecoveryDraft("n1", scope))?.content).toBe("typed in window two")
})

it("does not remove a left draft when a window that has no draft saves", async () => {
  const one = await openWindow()
  await closedWindowLeaves("left")
  await one.discardRecoveryDraft("n1", scope)
  await one.discardRecoveryDraft("/v/N.md", scope)
  expect(texts()).toEqual(["left"])
})

it("never takes the draft of this window for one that another window left", async () => {
  const one = await openWindow()
  await one.saveRecoveryDraft("n1", "mine", "markdown", "/v/N.md", scope)
  expect(await one.readLeftRecoveryDraft("n1", scope)).toBeNull()
})

it("drops a left draft only when the person decided about it", async () => {
  const one = await openWindow()
  await closedWindowLeaves("left")
  const found = await one.readRecoveryDraft("n1", scope)
  await one.discardRecoveryDraft("n1", scope, found)
  expect(texts()).toEqual([])
})

it("a restored draft belongs to the window: the next one replaces it, a save removes it", async () => {
  const one = await openWindow()
  await closedWindowLeaves("left")
  one.adoptRecoveryDraft("n1", (await one.readRecoveryDraft("n1", scope))!, scope)
  expect(one.inspectRecoveryQueue(scope)).toEqual({ pending: 0, failed: 0 })
  await one.saveRecoveryDraft("n1", "left and more", "markdown", "/v/N.md", scope)
  expect(texts()).toEqual(["left and more"])
  await one.discardRecoveryDraft("n1", scope)
  expect(texts()).toEqual([])
})

it("moves a left draft with a renamed file without making it this window's", async () => {
  const two = await openWindow()
  await two.saveRecoveryDraft("/v/A.canvas", "{}", "canvas", "/v/A.canvas", scope)
  const one = await openWindow()
  await one.remapRecoveryDraft("/v/A.canvas", "/v/B.canvas", "canvas", "/v/B.canvas", scope)
  expect(journal.drafts.map((d) => [d.id, d.content])).toEqual([["/v/B.canvas", "{}"]])
  await one.discardRecoveryDraft("/v/B.canvas", scope)
  expect(texts()).toEqual(["{}"])
})
