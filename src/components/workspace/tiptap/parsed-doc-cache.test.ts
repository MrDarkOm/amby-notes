import { beforeEach, describe, expect, it, vi } from "vitest"
import * as markdownMod from "./markdown"
import { clearParsedDocCache, getOrParseMarkdownDoc, parsedDocCacheStats } from "./parsed-doc-cache"

describe("parsed-doc-cache", () => {
  beforeEach(() => {
    clearParsedDocCache()
    vi.restoreAllMocks()
  })

  it("reuses parsed JSON for matching vault, noteId, revision and content", () => {
    const spy = vi.spyOn(markdownMod, "markdownToDoc")
    const first = getOrParseMarkdownDoc({
      vaultPath: "/vault-a",
      noteId: "n1",
      revision: "r1",
      markdown: "# Hello\n\nWorld",
    })
    const second = getOrParseMarkdownDoc({
      vaultPath: "/vault-a",
      noteId: "n1",
      revision: "r1",
      markdown: "# Hello\n\nWorld",
    })
    expect(second).toBe(first)
    expect(spy).toHaveBeenCalledTimes(1)
  })

  it("never returns stale content when vault, revision or dirty text changes", () => {
    const base = { vaultPath: "/vault-a", noteId: "n1", revision: "r1", markdown: "# A" }
    const a = getOrParseMarkdownDoc(base)
    const otherVault = getOrParseMarkdownDoc({ ...base, vaultPath: "/vault-b" })
    const otherRev = getOrParseMarkdownDoc({ ...base, revision: "r2" })
    const dirtySameRev = getOrParseMarkdownDoc({ ...base, markdown: "# A edited" })
    expect(otherVault).not.toBe(a)
    expect(otherRev).not.toBe(a)
    expect(dirtySameRev).not.toBe(a)
    expect(JSON.stringify(dirtySameRev)).toContain("A edited")
  })

  it("evicts oldest entries beyond the count bound", () => {
    for (let i = 0; i < 30; i++) {
      getOrParseMarkdownDoc({
        vaultPath: "/v",
        noteId: `n-${i}`,
        revision: "r1",
        markdown: `Note ${i}`,
      })
    }
    expect(parsedDocCacheStats().entries).toBe(24)
  })

  it("skips caching notes without a noteId or larger than 1 MiB UTF-16", () => {
    getOrParseMarkdownDoc({ noteId: null, markdown: "# No id" })
    getOrParseMarkdownDoc({
      vaultPath: "/v",
      noteId: "huge",
      revision: "r1",
      markdown: "a".repeat(600_000),
    })
    expect(parsedDocCacheStats().entries).toBe(0)
  })
})
