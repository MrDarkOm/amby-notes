// @vitest-environment happy-dom
// The notice of what is still loading (docs/notices.md, section 6.1): one for all loads, it says the current one,
// changes with it and goes by itself. A load that ends at once is never shown.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, render, screen } from "@testing-library/react"
import i18n from "@/lib/i18n"
import {
  trackBackgroundLoad,
  useBackgroundLoadsStore,
} from "@/lib/notices/use-background-loads-store"
import { BackgroundLoadsNotice } from "./background-loads-notice"

const notice = () => screen.queryByTestId("background-loads")
const tick = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
const start = (kind: "databases" | "links") => {
  let finish = () => {}
  act(() => {
    finish = useBackgroundLoadsStore.getState().start(kind)
  })
  return () => act(() => finish())
}

beforeEach(async () => {
  vi.useFakeTimers()
  await i18n.changeLanguage("en")
  useBackgroundLoadsStore.setState(useBackgroundLoadsStore.getInitialState())
  render(<BackgroundLoadsNotice />)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe("the notice of what is loading", () => {
  it("is not shown for a load that ends at once", async () => {
    const finish = start("databases")
    await tick(300)
    finish()
    await tick(2000)
    expect(notice()).toBeNull()
  })

  it("says what is loading, moves on to the next load and goes when all are finished", async () => {
    const databases = start("databases")
    const links = start("links")
    await tick(500)
    expect(notice()?.textContent).toBe("Loading databases…")
    await tick(1000)
    databases()
    expect(screen.getAllByTestId("background-loads")).toHaveLength(1)
    expect(notice()?.textContent).toBe("Building the graph of links…")
    links()
    await tick(0)
    expect(notice()).toBeNull()
  })

  it("does not flash when the load ends just after it appeared", async () => {
    const finish = start("links")
    await tick(450)
    finish()
    expect(notice()?.textContent).toBe("Building the graph of links…")
    await tick(800)
    expect(notice()).toBeNull()
  })

  it("is told to a screen reader and has nothing to close", async () => {
    start("links")
    await tick(500)
    expect(notice()?.getAttribute("role")).toBe("status")
    expect(notice()?.querySelector("button")).toBeNull()
  })

  it("counts the notes while a vault is opened, then names the next stage", async () => {
    const open = useBackgroundLoadsStore.getState().setOpening
    act(() => open({ stage: "notes", done: 1200, total: 100000 }))
    await tick(500)
    expect(notice()?.textContent).toBe("Reading notes: 1,200 of 100,000")
    expect(notice()?.getAttribute("role")).toBe("progressbar")
    act(() => open({ stage: "notes", done: 34000, total: 100000 }))
    expect(notice()?.textContent).toBe("Reading notes: 34,000 of 100,000")
    act(() => open({ stage: "search" }))
    expect(notice()?.textContent).toBe("Preparing search and links…")
    expect(notice()?.getAttribute("role")).toBe("status")
    act(() => open({ stage: "databases" }))
    expect(notice()?.textContent).toBe("Loading databases…")
    await tick(1000)
    act(() => open(null))
    await tick(0)
    expect(notice()).toBeNull()
  })

  it("goes also when a load fails, and the failure reaches the caller", async () => {
    let reject = (_: Error) => {}
    const work = new Promise<void>((_, no) => (reject = no))
    const tracked = trackBackgroundLoad("databases", work)
    const caught = tracked.catch((error: Error) => error.message)
    await tick(2000)
    expect(notice()).not.toBeNull()
    reject(new Error("no"))
    await tick(0)
    expect(notice()).toBeNull()
    expect(await caught).toBe("no")
  })
})
