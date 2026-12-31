import { beforeEach, describe, expect, it, vi } from "vitest"

const saveSession = vi.hoisted(() => vi.fn(async () => undefined))
vi.mock("../app-config", () => ({ saveSession, SESSION_SCHEMA_VERSION: 1 }))

import { useTabsStore, type Tab } from "../use-tabs-store"
import { saveOpenSession } from "./use-session-persistence"

const tab = (key: string, fileId: string, title: string) =>
  ({ key, kind: "document", fileId, title }) as Tab

beforeEach(() => saveSession.mockClear())

describe("the saved session", () => {
  it("names a note once when a second pane shows it too", async () => {
    useTabsStore.setState({
      tabs: [tab("1", "a", "A"), tab("2", "b", "B"), tab("3", "a", "A")],
      activeTabKey: "3",
    })
    await saveOpenSession(() => false)
    expect(saveSession).toHaveBeenCalledWith(
      expect.objectContaining({
        activeFileId: "a",
        tabs: [
          { fileId: "a", title: "A" },
          { fileId: "b", title: "B" },
        ],
      }),
    )
  })

  it("keeps the last note when a page that is not restored is the active one", async () => {
    useTabsStore.setState({
      tabs: [tab("1", "a", "A"), tab("2", "b", "B")],
      activeTabKey: "2",
    })
    useTabsStore.setState({
      tabs: [
        tab("1", "a", "A"),
        tab("2", "b", "B"),
        { ...tab("3", "__whats_new__", "New"), kind: "whatsNew" },
      ],
      activeTabKey: "3",
    })
    await saveOpenSession(() => false)
    expect(saveSession).toHaveBeenCalledWith(expect.objectContaining({ activeFileId: "b" }))
  })

  it("falls back to the first tab when that note was closed meanwhile", async () => {
    useTabsStore.setState({ tabs: [tab("2", "b", "B")], activeTabKey: "2" })
    useTabsStore.setState({
      tabs: [tab("1", "a", "A"), { ...tab("3", "__graph__", "Graph"), kind: "graph" }],
      activeTabKey: "3",
    })
    await saveOpenSession(() => false)
    expect(saveSession).toHaveBeenCalledWith(expect.objectContaining({ activeFileId: "a" }))
  })
})
