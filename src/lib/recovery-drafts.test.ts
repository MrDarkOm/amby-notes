import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  discardRecoveryDraft,
  migrateLegacyRecoveryDrafts,
  readRecoveryDraft,
  remapRecoveryDraft,
  scheduleRecoveryDraft,
  flushRecoveryDraft,
  saveRecoveryDraft,
  inspectRecoveryQueue,
  subscribeRecoveryProblems,
} from "./recovery-drafts"
import { commands, type RecoveryEntry } from "@/lib/bindings"
import { logger } from "@/lib/logger"

describe("recovery drafts", () => {
  const path = "/vault/Note.md"

  beforeEach(() => {
    const values = new Map<string, string>()
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
      key: (index: number) => [...values.keys()][index] ?? null,
      get length() {
        return values.size
      },
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  describe("web / localStorage fallback", () => {
    it("inspects pending recovery counters without persisting or exposing draft data", async () => {
      vi.useFakeTimers()
      const scope = { vault: "/private-vault", generation: 91 }
      const setItem = vi.spyOn(localStorage, "setItem")
      scheduleRecoveryDraft(
        "private-id",
        "private-content",
        "markdown",
        "/private/Secret.md",
        scope,
      )
      setItem.mockClear()
      const result = inspectRecoveryQueue(scope)
      expect(result).toEqual({ pending: 1, failed: 0 })
      expect(inspectRecoveryQueue({ vault: "/other", generation: 92 })).toEqual({
        pending: 0,
        failed: 0,
      })
      expect(setItem).not.toHaveBeenCalled()
      expect(JSON.stringify(result)).not.toContain("private")
      await discardRecoveryDraft("private-id", scope)
      vi.useRealTimers()
    })
    it("coalesces rapid edits while preserving the latest snapshot", async () => {
      vi.useFakeTimers()
      const setItem = vi.spyOn(localStorage, "setItem")
      scheduleRecoveryDraft(path, "first", "markdown", path)
      scheduleRecoveryDraft(path, "second", "markdown", path)
      scheduleRecoveryDraft(path, "latest", "markdown", path)

      await flushRecoveryDraft(path, "markdown")

      expect((await readRecoveryDraft(path))?.content).toBe("latest")
      expect(setItem).toHaveBeenCalledTimes(2)
      vi.useRealTimers()
    })

    it("keeps an unsaved buffer until a successful save clears it", async () => {
      await saveRecoveryDraft(path, "unsaved text")
      expect((await readRecoveryDraft(path))?.content).toBe("unsaved text")
      await discardRecoveryDraft(path)
      expect(await readRecoveryDraft(path)).toBeNull()
    })

    it("moves a recovery draft with a renamed canvas", async () => {
      const renamedPath = "/vault/Renamed.canvas"
      await saveRecoveryDraft(path, '{"nodes":[],"edges":[]}')

      await remapRecoveryDraft(path, renamedPath)

      expect(await readRecoveryDraft(path)).toBeNull()
      expect((await readRecoveryDraft(renamedPath))?.content).toBe('{"nodes":[],"edges":[]}')
      await discardRecoveryDraft(renamedPath)
    })

    it("keeps a newer draft created while the old recovery is being moved", async () => {
      const oldPath = "/vault/Old.canvas"
      const newPath = "/vault/New.canvas"
      await saveRecoveryDraft(oldPath, "older draft", "canvas", oldPath)
      const moving = remapRecoveryDraft(oldPath, newPath, "canvas", newPath)
      scheduleRecoveryDraft(newPath, "newer draft", "canvas", newPath)
      await moving
      await flushRecoveryDraft(newPath, "canvas")
      expect((await readRecoveryDraft(newPath))?.content).toBe("newer draft")
      await discardRecoveryDraft(oldPath)
      await discardRecoveryDraft(newPath)
    })

    it("does not replace a newer edit while changing the path hint of a stable id", async () => {
      const id = "stable-note-id"
      await saveRecoveryDraft(id, "older draft", "markdown", "/vault/Old.md")
      const moving = remapRecoveryDraft(id, id, "markdown", "/vault/New.md")
      scheduleRecoveryDraft(id, "newer draft", "markdown", "/vault/New.md")
      await moving
      await flushRecoveryDraft(id, "markdown")
      const draft = await readRecoveryDraft(id)
      expect(draft?.content).toBe("newer draft")
      expect(draft?.pathHint).toBe("/vault/New.md")
      await discardRecoveryDraft(id)
    })

    it("keeps a newer source draft when it changes during the move", async () => {
      const oldPath = "/vault/source-old.canvas"
      const newPath = "/vault/source-new.canvas"
      await saveRecoveryDraft(oldPath, "old", "canvas", oldPath)
      const moving = remapRecoveryDraft(oldPath, newPath, "canvas", newPath)
      scheduleRecoveryDraft(oldPath, "newer source", "canvas", oldPath)
      await moving
      await flushRecoveryDraft(oldPath, "canvas")
      expect((await readRecoveryDraft(oldPath))?.content).toBe("newer source")
      await discardRecoveryDraft(oldPath)
      await discardRecoveryDraft(newPath)
    })

    it("preserves an existing destination recovery instead of overwriting it", async () => {
      const oldPath = "/vault/collision-old.canvas"
      const newPath = "/vault/collision-new.canvas"
      await saveRecoveryDraft(oldPath, "first draft", "canvas", oldPath)
      await saveRecoveryDraft(newPath, "other draft", "canvas", newPath)
      await remapRecoveryDraft(oldPath, newPath, "canvas", newPath)
      expect((await readRecoveryDraft(oldPath))?.content).toBe("first draft")
      expect((await readRecoveryDraft(newPath))?.content).toBe("other draft")
      await discardRecoveryDraft(oldPath)
      await discardRecoveryDraft(newPath)
    })

    it("ignores and cleans up expired or corrupt drafts", async () => {
      const expiredKey = "amby:recovery-draft:" + encodeURIComponent("/vault/Expired.md")
      localStorage.setItem(
        expiredKey,
        JSON.stringify({ content: "old", savedAt: Date.now() - 15 * 24 * 60 * 60 * 1_000 }),
      )
      expect(await readRecoveryDraft("/vault/Expired.md")).toBeNull()
      expect(localStorage.getItem(expiredKey)).toBeNull()

      const corruptKey = "amby:recovery-draft:" + encodeURIComponent("/vault/Corrupt.md")
      localStorage.setItem(corruptKey, "not valid json")
      expect(await readRecoveryDraft("/vault/Corrupt.md")).toBeNull()
    })
  })

  it("does not turn later edits into immediate writes after the first recovery save", async () => {
    vi.useFakeTimers()
    const setItem = vi.spyOn(localStorage, "setItem")
    const scopedPath = "/vault/coalesced-after-first.md"
    scheduleRecoveryDraft(scopedPath, "first", "markdown", scopedPath)
    await Promise.resolve()
    expect(setItem).toHaveBeenCalledTimes(1)

    scheduleRecoveryDraft(scopedPath, "second", "markdown", scopedPath)
    scheduleRecoveryDraft(scopedPath, "latest", "markdown", scopedPath)
    expect(setItem).toHaveBeenCalledTimes(1)
    await flushRecoveryDraft(scopedPath, "markdown")
    expect(setItem).toHaveBeenCalledTimes(2)
    expect((await readRecoveryDraft(scopedPath))?.content).toBe("latest")
    await discardRecoveryDraft(scopedPath)
    vi.useRealTimers()
  })

  describe("desktop mode with Tauri IPC", () => {
    beforeEach(() => {
      vi.stubGlobal("window", {
        __TAURI_INTERNALS__: {},
      })
    })

    it("routes save, read, and delete through generated IPC commands", async () => {
      const mockEntry: RecoveryEntry = {
        version: 1,
        vaultGeneration: 1,
        documentKind: "markdown",
        id: "note-123",
        pathHint: "/vault/Note.md",
        savedAtMs: 123456789,
        content: "desktop draft content",
        contentHash: "hash123",
      }

      vi.spyOn(commands, "saveRecovery").mockResolvedValue({
        status: "ok",
        data: mockEntry,
      })
      vi.spyOn(commands, "readRecovery").mockResolvedValue({
        status: "ok",
        data: mockEntry,
      })
      vi.spyOn(commands, "deleteRecovery").mockResolvedValue({
        status: "ok",
        data: null,
      })

      await saveRecoveryDraft("note-123", "desktop draft content", "markdown", "/vault/Note.md")
      expect(commands.saveRecovery).toHaveBeenCalledWith(
        "note-123",
        "markdown",
        "/vault/Note.md",
        "desktop draft content",
        null,
        null,
        null,
        null,
      )

      const read = await readRecoveryDraft("note-123")
      expect(read).toEqual({
        content: "desktop draft content",
        savedAt: 123456789,
        id: "note-123",
        documentKind: "markdown",
        pathHint: "/vault/Note.md",
        contentHash: "hash123",
      })

      await discardRecoveryDraft("note-123")
      expect(commands.readRecovery).toHaveBeenCalledWith("note-123", null, null, null)
      expect(commands.deleteRecovery).toHaveBeenCalledWith("note-123", "hash123", null, null)
    })

    it("migrates valid legacy localStorage drafts to backend journal and clears localStorage only on success", async () => {
      const legacyKey = "amby:recovery-draft:" + encodeURIComponent("/vault/Legacy.md")
      localStorage.setItem(
        legacyKey,
        JSON.stringify({ content: "legacy content", savedAt: Date.now() }),
      )

      const savedEntry: RecoveryEntry = {
        version: 1,
        vaultGeneration: 1,
        documentKind: "markdown",
        id: "/vault/Legacy.md",
        pathHint: "/vault/Legacy.md",
        savedAtMs: Date.now(),
        content: "legacy content",
        contentHash: "abc",
      }

      vi.spyOn(commands, "saveRecovery").mockResolvedValue({
        status: "ok",
        data: savedEntry,
      })
      vi.spyOn(commands, "readRecovery").mockResolvedValue({
        status: "ok",
        data: savedEntry,
      })

      const count = await migrateLegacyRecoveryDrafts()
      expect(count).toBe(1)
      expect(commands.saveRecovery).toHaveBeenCalledWith(
        "/vault/Legacy.md",
        "markdown",
        "/vault/Legacy.md",
        "legacy content",
        null,
        null,
        null,
        null,
      )
      // Cleared from localStorage after verified write
      expect(localStorage.getItem(legacyKey)).toBeNull()
    })

    it("cleans up corrupt legacy localStorage entries during migration without calling save", async () => {
      const corruptKey = "amby:recovery-draft:" + encodeURIComponent("/vault/Corrupt.md")
      localStorage.setItem(corruptKey, "{ broken")

      const saveSpy = vi.spyOn(commands, "saveRecovery")

      const count = await migrateLegacyRecoveryDrafts()
      expect(count).toBe(0)
      expect(saveSpy).not.toHaveBeenCalled()
      expect(localStorage.getItem(corruptKey)).toBeNull()
    })

    it("logs a failed draft write with a code and reports it once until a write succeeds", async () => {
      const warn = vi.spyOn(logger, "warn").mockImplementation(() => null)
      const listener = vi.fn()
      const unsubscribe = subscribeRecoveryProblems(listener)
      const save = vi.spyOn(commands, "saveRecovery").mockRejectedValue(new Error("disk full"))
      const scope = { vault: "/vault", generation: 7 }

      scheduleRecoveryDraft("note-w", "one", "markdown", "/vault/W.md", scope)
      await expect(flushRecoveryDraft("note-w", "markdown", scope)).rejects.toThrow()
      await expect(flushRecoveryDraft("note-w", "markdown", scope)).rejects.toThrow()

      expect(warn).toHaveBeenCalledWith("recovery.write_failed", expect.any(Object))
      expect(JSON.stringify(warn.mock.calls)).not.toContain("disk full")
      expect(listener).toHaveBeenCalledTimes(1)
      expect(listener).toHaveBeenCalledWith({ id: "note-w", kind: "write", failed: true })

      save.mockResolvedValue({
        status: "ok",
        data: {
          version: 1,
          vaultGeneration: 7,
          documentKind: "markdown",
          id: "note-w",
          pathHint: "/vault/W.md",
          savedAtMs: 1,
          content: "one",
          contentHash: "h",
        },
      })
      await flushRecoveryDraft("note-w", "markdown", scope)
      expect(listener).toHaveBeenLastCalledWith({ id: "note-w", kind: "write", failed: false })
      expect(listener).toHaveBeenCalledTimes(2)
      unsubscribe()
    })

    it("does not hide a failed draft read as a missing draft", async () => {
      const warn = vi.spyOn(logger, "warn").mockImplementation(() => null)
      const listener = vi.fn()
      const unsubscribe = subscribeRecoveryProblems(listener)
      vi.spyOn(commands, "readRecovery").mockRejectedValue(new Error("io error"))

      await expect(readRecoveryDraft("note-r")).resolves.toBeNull()

      expect(warn).toHaveBeenCalledWith("recovery.read_failed", expect.any(Object))
      expect(listener).toHaveBeenCalledWith({ id: "note-r", kind: "read", failed: true })
      unsubscribe()
    })

    it("preserves legacy localStorage entries if backend journal write fails", async () => {
      const legacyKey = "amby:recovery-draft:" + encodeURIComponent("/vault/Failed.md")
      localStorage.setItem(legacyKey, JSON.stringify({ content: "keep me", savedAt: Date.now() }))

      vi.spyOn(commands, "saveRecovery").mockRejectedValue(new Error("disk full"))

      const count = await migrateLegacyRecoveryDrafts()
      expect(count).toBe(0)
      // Must NOT be deleted if save failed!
      expect(localStorage.getItem(legacyKey)).not.toBeNull()
    })

    it("does not migrate a legacy draft from another vault", async () => {
      const currentKey = "amby:recovery-draft:" + encodeURIComponent("/vault/Current.md")
      const otherKey = "amby:recovery-draft:" + encodeURIComponent("/other/Other.md")
      localStorage.setItem(currentKey, JSON.stringify({ content: "current", savedAt: Date.now() }))
      localStorage.setItem(otherKey, JSON.stringify({ content: "other", savedAt: Date.now() }))

      const save = vi.spyOn(commands, "saveRecovery").mockImplementation(async (id) => ({
        status: "ok",
        data: {
          version: 1,
          vaultGeneration: 5,
          documentKind: "markdown",
          id,
          pathHint: id,
          savedAtMs: Date.now(),
          content: id.endsWith("Current.md") ? "current" : "other",
          contentHash: "hash",
        },
      }))
      vi.spyOn(commands, "readRecovery").mockResolvedValue({
        status: "ok",
        data: {
          version: 1,
          vaultGeneration: 5,
          documentKind: "markdown",
          id: "/vault/Current.md",
          pathHint: "/vault/Current.md",
          savedAtMs: Date.now(),
          content: "current",
          contentHash: "hash",
        },
      })

      const count = await migrateLegacyRecoveryDrafts({ vault: "/vault", generation: 5 })
      expect(count).toBe(1)
      expect(save).toHaveBeenCalledOnce()
      expect(save.mock.calls[0][0]).toBe("/vault/Current.md")
      expect(localStorage.getItem(currentKey)).toBeNull()
      expect(localStorage.getItem(otherKey)).not.toBeNull()
    })

    it.each([true, false])(
      "discard waits for a queued replacement (first save succeeds: %s)",
      async (success) => {
        vi.stubEnv("AMBY_SHELL_PLATFORM", "android")
        const id = "discard-handoff-" + success
        const entry: RecoveryEntry = {
          version: 1,
          vaultGeneration: 1,
          documentKind: "markdown",
          id,
          pathHint: path,
          savedAtMs: Date.now(),
          content: "first",
          contentHash: "first-hash",
        }
        const save = vi
          .spyOn(commands, "saveRecovery")
          .mockImplementation(async (_id, _kind, _path, content) => {
            if (content === "first" && !success) throw new Error("storage full")
            return { status: "ok", data: { ...entry, content, contentHash: content + "-hash" } }
          })
        const remove = vi
          .spyOn(commands, "deleteRecovery")
          .mockResolvedValue({ status: "ok", data: null })
        try {
          scheduleRecoveryDraft(id, "first", "markdown", path)
          scheduleRecoveryDraft(id, "latest", "markdown", path)
          await discardRecoveryDraft(id)
          expect(save).toHaveBeenCalledTimes(2)
          expect(remove).toHaveBeenCalledExactlyOnceWith(id, "latest-hash", null, null)
        } finally {
          vi.unstubAllEnvs()
        }
      },
    )

    it("does not let an old discard remove a newer draft", async () => {
      const oldEntry: RecoveryEntry = {
        version: 1,
        vaultGeneration: 1,
        documentKind: "markdown",
        id: "stale-discard-test",
        pathHint: "/vault/stale.md",
        savedAtMs: Date.now(),
        content: "old",
        contentHash: "old-hash",
      }
      const newerEntry = { ...oldEntry, content: "new", contentHash: "new-hash" }
      let resolveFirst!: (value: { status: "ok"; data: RecoveryEntry }) => void
      let saveCount = 0
      vi.spyOn(commands, "saveRecovery").mockImplementation(async () => {
        saveCount += 1
        if (saveCount === 1)
          return new Promise((resolve) => {
            resolveFirst = resolve as typeof resolveFirst
          })
        return { status: "ok", data: newerEntry }
      })
      vi.spyOn(commands, "deleteRecovery").mockResolvedValue({ status: "ok", data: null })
      vi.spyOn(commands, "readRecovery").mockResolvedValue({ status: "ok", data: newerEntry })

      scheduleRecoveryDraft("stale-discard-test", "old", "markdown", "/vault/stale.md")
      const discard = discardRecoveryDraft("stale-discard-test")
      await Promise.resolve()
      scheduleRecoveryDraft("stale-discard-test", "new", "markdown", "/vault/stale.md")
      resolveFirst({ status: "ok", data: oldEntry })
      await discard

      expect(commands.deleteRecovery).not.toHaveBeenCalled()
      expect((await readRecoveryDraft("stale-discard-test"))?.content).toBe("new")
      await flushRecoveryDraft("stale-discard-test", "markdown")
      await discardRecoveryDraft("stale-discard-test")
    })
  })
  describe("write timing", () => {
    const edit = async (platform: string, waitMs: number) => {
      vi.stubEnv("AMBY_SHELL_PLATFORM", platform)
      vi.useFakeTimers()
      const setItem = vi.spyOn(localStorage, "setItem")
      try {
        scheduleRecoveryDraft("timing", "first", "markdown", path)
        await vi.advanceTimersByTimeAsync(10)
        scheduleRecoveryDraft("timing", "second", "markdown", path)
        await vi.advanceTimersByTimeAsync(waitMs)
        // The queue answers reads with the newest text; only a stored value survives a crash.
        const stored = setItem.mock.calls.map(([, value]) => String(value))
        return stored.some((value) => value.includes('"second"')) ? "second" : "first"
      } finally {
        await discardRecoveryDraft("timing")
        vi.useRealTimers()
        vi.unstubAllEnvs()
      }
    }

    it("on the phone, starts the next Markdown draft without a second typing delay", async () => {
      expect(await edit("android", 0)).toBe("second")
    })

    it("on the phone, coalesces updates while the previous draft is in flight", async () => {
      vi.stubEnv("AMBY_SHELL_PLATFORM", "android")
      vi.useFakeTimers()
      const setItem = vi.spyOn(localStorage, "setItem")
      try {
        for (const text of ["first", "intermediate", "latest"])
          scheduleRecoveryDraft("in-flight", text, "markdown", path)
        expect(setItem).toHaveBeenCalledTimes(1)
        await vi.advanceTimersByTimeAsync(0)
        expect(setItem).toHaveBeenCalledTimes(2)
        expect(setItem.mock.lastCall?.[1]).toContain('"latest"')
      } finally {
        await discardRecoveryDraft("in-flight")
        vi.useRealTimers()
        vi.unstubAllEnvs()
      }
    })

    it("on the phone, a failed write hands off to a newer edit without looping", async () => {
      vi.stubEnv("AMBY_SHELL_PLATFORM", "android")
      vi.useFakeTimers()
      const scope = { vault: "/vault", generation: 141 }
      const setItem = vi.spyOn(localStorage, "setItem").mockImplementationOnce(() => {
        throw new Error("storage full")
      })
      try {
        scheduleRecoveryDraft("handoff", "first", "markdown", path, scope)
        scheduleRecoveryDraft("handoff", "latest", "markdown", path, scope)
        await vi.advanceTimersByTimeAsync(0)
        expect(setItem).toHaveBeenCalledTimes(2)
        expect((await readRecoveryDraft("handoff", scope))?.content).toBe("latest")
        expect(inspectRecoveryQueue(scope).failed).toBe(0)
      } finally {
        await discardRecoveryDraft("handoff", scope)
        vi.useRealTimers()
        vi.unstubAllEnvs()
      }
    })

    it("on the phone, a relaunch after a force-stop offers the text typed 100 ms before", async () => {
      vi.stubEnv("AMBY_SHELL_PLATFORM", "android")
      vi.useFakeTimers()
      try {
        scheduleRecoveryDraft("relaunch", "first", "markdown", path)
        await vi.advanceTimersByTimeAsync(10)
        scheduleRecoveryDraft("relaunch", "typed last", "markdown", path)
        await vi.advanceTimersByTimeAsync(100)
        // The process dies here: a new module instance has an empty queue and only the stored draft.
        vi.resetModules()
        const relaunched = await import("./recovery-drafts")
        const draft = await relaunched.readRecoveryDraft("relaunch")
        expect(draft?.content).toBe("typed last")
        await relaunched.discardRecoveryDraft("relaunch")
      } finally {
        vi.useRealTimers()
        vi.unstubAllEnvs()
      }
    })

    it("on the desktop, keeps the 500 ms coalescing window", async () => {
      expect(await edit("macos", 100)).toBe("first")
      expect(await edit("macos", 500)).toBe("second")
    })
  })
})
