// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { afterOpenNote } from "./after-open-note"
import { useDocStore, type Document } from "./use-doc-store"
import { useTabsStore } from "./use-tabs-store"
import { useVaultStore } from "./use-vault-store"

const openTab = (kind: "document" | "graph") => {
  useTabsStore.setState({
    tabs: [{ key: "t", kind, fileId: "n", title: "", history: ["n"], historyIndex: 0 }],
    activeTabKey: "t",
  } as never)
}

describe("work that waits for the open note", () => {
  let ran: ReturnType<typeof vi.fn<() => void>>
  beforeEach(() => {
    vi.useFakeTimers()
    ran = vi.fn<() => void>()
    useDocStore.setState(useDocStore.getInitialState())
    useVaultStore.setState({ switching: false })
    useTabsStore.setState({ tabs: [], activeTabKey: "" } as never)
  })
  afterEach(() => vi.useRealTimers())

  it("starts soon after the note of the active tab is loaded, not before", () => {
    openTab("document")
    afterOpenNote(ran)
    vi.advanceTimersByTime(3000)
    expect(ran).not.toHaveBeenCalled()
    useDocStore.setState({ openDocs: { n: { id: "n" } as Document } })
    vi.advanceTimersByTime(600)
    expect(ran).toHaveBeenCalledOnce()
  })

  it("waits for the tabs of a vault that is still opening", () => {
    useVaultStore.setState({ switching: true })
    afterOpenNote(ran)
    vi.advanceTimersByTime(2000)
    expect(ran).not.toHaveBeenCalled()
    useVaultStore.setState({ switching: false })
    vi.advanceTimersByTime(600)
    expect(ran).toHaveBeenCalledOnce()
  })

  it("does not wait without an open note, nor for ever for one that does not load", () => {
    openTab("graph")
    afterOpenNote(ran)
    vi.advanceTimersByTime(600)
    expect(ran).toHaveBeenCalledOnce()
    openTab("document")
    afterOpenNote(ran)
    vi.advanceTimersByTime(6000)
    expect(ran).toHaveBeenCalledTimes(2)
  })

  it("waits while the window is busy drawing", () => {
    openTab("document")
    afterOpenNote(ran)
    vi.advanceTimersByTime(300)
    useDocStore.setState({ openDocs: { n: { id: "n" } as Document } })
    for (let i = 0; i < 8; i += 1) {
      vi.setSystemTime(Date.now() + 200)
      vi.advanceTimersByTime(100)
    }
    expect(ran).not.toHaveBeenCalled()
    vi.advanceTimersByTime(600)
    expect(ran).toHaveBeenCalledOnce()
  })

  it("keeps waiting when it is asked again while the vault still settles", () => {
    openTab("document")
    const cancel = afterOpenNote(ran)
    vi.advanceTimersByTime(300)
    useDocStore.setState({ openDocs: { n: { id: "n" } as Document } })
    vi.advanceTimersByTime(100)
    cancel()
    afterOpenNote(ran)
    vi.advanceTimersByTime(300)
    expect(ran).not.toHaveBeenCalled()
    vi.advanceTimersByTime(400)
    expect(ran).toHaveBeenCalledOnce()
    afterOpenNote(ran)
    vi.advanceTimersByTime(150)
    expect(ran).toHaveBeenCalledTimes(2)
  })

  it("waits also when it is asked only after the note was loaded", () => {
    useVaultStore.setState({ switching: true })
    openTab("document")
    useDocStore.setState({ openDocs: { n: { id: "n" } as Document } })
    useVaultStore.setState({ switching: false })
    afterOpenNote(ran)
    vi.advanceTimersByTime(300)
    expect(ran).not.toHaveBeenCalled()
    vi.advanceTimersByTime(400)
    expect(ran).toHaveBeenCalledOnce()
  })

  it("does nothing once cancelled", () => {
    afterOpenNote(ran)()
    vi.advanceTimersByTime(9000)
    expect(ran).not.toHaveBeenCalled()
  })
})
