import { describe, expect, it, vi } from "vitest"

import { createStoreDetailsLoader } from "./store-details"

describe("plugin store details loader", () => {
  it("fetches each repository once and shares the result", async () => {
    const fetcher = vi.fn(async () => ({
      readmeHtml: "<h1>Hi</h1>",
      updatedAt: "2026-12-08T10:00:00Z",
      packageSize: 1200,
    }))
    const load = createStoreDetailsLoader(fetcher)
    const [a, b] = await Promise.all([load("alice/kanban"), load("alice/kanban")])
    expect(a).toEqual({
      readmeHtml: "<h1>Hi</h1>",
      updatedAt: "2026-12-08T10:00:00Z",
      packageSize: 1200,
    })
    expect(b).toBe(a)
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  it("does not cache a failure, so the next open retries", async () => {
    const fetcher = vi
      .fn()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({ readmeHtml: null, updatedAt: null, packageSize: null })
    const load = createStoreDetailsLoader(fetcher)
    await expect(load("alice/kanban")).rejects.toThrow("offline")
    await expect(load("alice/kanban")).resolves.toEqual({
      readmeHtml: null,
      updatedAt: null,
      packageSize: null,
    })
    expect(fetcher).toHaveBeenCalledTimes(2)
  })

  it("returns empty details where the desktop backend is unavailable", async () => {
    await expect(createStoreDetailsLoader(null)("alice/kanban")).resolves.toEqual({
      readmeHtml: null,
      updatedAt: null,
      packageSize: null,
    })
  })
})
