// @vitest-environment happy-dom
// The recovery journal keeps the revision of the file a draft was written over.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { commands, type RecoveryEntry } from "@/lib/bindings"
import {
  rebaseRecoveryDraft,
  readRecoveryDraft,
  saveRecoveryDraft,
  discardRecoveryDraft,
} from "@/lib/recovery-drafts"

const entry = (over: Partial<RecoveryEntry> = {}): RecoveryEntry => ({
  version: 1,
  vaultGeneration: 1,
  documentKind: "markdown",
  id: "n",
  pathHint: "/v/n.md",
  savedAtMs: 1,
  content: "text",
  contentHash: "h",
  ...over,
})
const scope = { vault: "/v", generation: 1 }

beforeEach(() => {
  Object.defineProperty(window, "__TAURI_INTERNALS__", { value: {}, configurable: true })
  vi.spyOn(commands, "saveRecovery").mockResolvedValue({ status: "ok", data: entry() })
  vi.spyOn(commands, "deleteRecovery").mockResolvedValue({ status: "ok", data: null })
})
afterEach(async () => {
  await discardRecoveryDraft("n", scope)
  vi.restoreAllMocks()
  Reflect.deleteProperty(window, "__TAURI_INTERNALS__")
})

describe("the base revision of a draft", () => {
  it("is written with the draft and read back", async () => {
    await saveRecoveryDraft("n", "text", "markdown", "/v/n.md", scope, "r1")
    expect(vi.mocked(commands.saveRecovery).mock.lastCall?.[7]).toBe("r1")
    await discardRecoveryDraft("n", scope)
    vi.spyOn(commands, "readRecovery").mockResolvedValue({
      status: "ok",
      data: entry({ baseRevision: "r1" }),
    })
    expect((await readRecoveryDraft("n", scope))?.baseRevision).toBe("r1")
  })

  it("moves to the new file of a save that did not take all of the draft", async () => {
    await saveRecoveryDraft("n", "text and more", "markdown", "/v/n.md", scope, "r1")
    rebaseRecoveryDraft("n", "r2", "text", scope)
    await vi.waitFor(() => expect(vi.mocked(commands.saveRecovery).mock.lastCall?.[7]).toBe("r2"))
    expect(vi.mocked(commands.saveRecovery).mock.lastCall?.[3]).toBe("text and more")
  })

  it("leaves a draft alone that says what was just saved", async () => {
    await saveRecoveryDraft("n", "text", "markdown", "/v/n.md", scope, "r1")
    rebaseRecoveryDraft("n", "r2", "text", scope)
    expect(commands.saveRecovery).toHaveBeenCalledTimes(1)
  })
})
