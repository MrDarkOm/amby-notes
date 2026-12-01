// @vitest-environment happy-dom
// "Copy instructions for an agent" (docs/road/agent-tasks.md, step 6): the text comes from the backend,
// unchanged, to the clipboard. A success is silent (an instant action, docs/notices.md section 2.1); a
// failure is one warning in the notification centre, in words, never the text of an error.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { copyDatabaseAgentGuide } from "./copy-agent-guide"
import { useDatabaseStore } from "./database-store"
import { useAppNoticesStore } from "../notices/use-app-notices-store"

const calls = vi.hoisted(() => ({
  getDatabaseAgentGuide: vi.fn<(databaseId: string, generation: number) => Promise<unknown>>(),
}))
vi.mock("@/lib/storage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/storage")>()),
  ...calls,
}))

const writeText = vi.fn<(text: string) => Promise<void>>()

beforeEach(() => {
  calls.getDatabaseAgentGuide.mockReset()
  writeText.mockReset()
  writeText.mockResolvedValue(undefined)
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true })
  useAppNoticesStore.setState(useAppNoticesStore.getInitialState())
  useDatabaseStore.setState({ vaultGeneration: 7 })
})
afterEach(() => vi.restoreAllMocks())

const notices = () => useAppNoticesStore.getState().notices

describe("copying the instructions for an agent", () => {
  it("copies the text of the backend as it is and says nothing", async () => {
    const text = "## Working with the database `Задачи`\n\nline two\n"
    calls.getDatabaseAgentGuide.mockResolvedValue({
      databaseId: "DB1",
      name: "Задачи",
      path: "Задачи",
      text,
    })
    await expect(copyDatabaseAgentGuide("DB1")).resolves.toBe(true)
    expect(calls.getDatabaseAgentGuide).toHaveBeenCalledWith("DB1", 7)
    expect(writeText).toHaveBeenCalledExactlyOnceWith(text)
    expect(notices()).toEqual([])
  })

  it("is one warning in the centre, in words, when the backend refuses", async () => {
    calls.getDatabaseAgentGuide.mockRejectedValue(new Error("notFound /Users/me/secret/vault"))
    await expect(copyDatabaseAgentGuide("DB1")).resolves.toBe(false)
    await copyDatabaseAgentGuide("DB1")
    expect(writeText).not.toHaveBeenCalled()
    expect(notices()).toHaveLength(1)
    const [notice] = notices()
    expect(notice).toMatchObject({
      id: "database-agent-guide-failed",
      level: "warning",
      titleKey: "databaseWorkspace.agentGuideFailed",
      lineKey: "notices.app.nothingChanged",
    })
    expect(JSON.stringify(notice)).not.toContain("secret")
  })

  it("is the same single warning when the clipboard refuses", async () => {
    calls.getDatabaseAgentGuide.mockResolvedValue({
      databaseId: "DB1",
      name: "T",
      path: "T",
      text: "x",
    })
    writeText.mockRejectedValue(new Error("NotAllowedError: denied"))
    await expect(copyDatabaseAgentGuide("DB1")).resolves.toBe(false)
    expect(notices().map((notice) => notice.id)).toEqual(["database-agent-guide-failed"])
    expect(JSON.stringify(notices())).not.toContain("denied")
  })

  it("does not ask the backend without a vault generation", async () => {
    useDatabaseStore.setState({ vaultGeneration: null })
    await expect(copyDatabaseAgentGuide("DB1")).resolves.toBe(false)
    expect(calls.getDatabaseAgentGuide).not.toHaveBeenCalled()
    expect(notices()).toHaveLength(1)
  })
})
