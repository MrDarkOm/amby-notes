// @vitest-environment happy-dom
// F2, Delete and a drag do not start what the core would only refuse: the line under the tree says why.
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import i18n from "@/lib/i18n"
import type { DatabaseSummary, RecoveryIssue, TreeItem } from "@/lib/storage"

const storage = vi.hoisted(() => ({ listRecoveryIssues: vi.fn() }))
vi.mock("@/lib/storage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/storage")>()),
  ...storage,
}))
vi.mock("@tanstack/react-virtual", () => ({
  measureElement: () => 0,
  observeElementRect: () => undefined,
  useVirtualizer: ({ count }: { count: number }) => ({
    getTotalSize: () => count * 29,
    getVirtualItems: () =>
      Array.from({ length: count }, (_, index) => ({ key: index, index, start: index * 29 })),
    measureElement: () => {},
    scrollToIndex: () => {},
  }),
}))

import { useVaultStore } from "../use-vault-store"
import { useDatabaseStore } from "../database/database-store"
import { resetRecoveryHold } from "../database/recovery-hold"
import { useTreeMessageStore } from "./use-tree-message-store"
import { SidebarTree } from "./sidebar-tree"

const DB = "01J00000000000000000000010"
const file = (id: string, path: string): TreeItem => ({ id, path, name: id, type: "file" })
const TREE: TreeItem[] = [
  {
    id: DB,
    path: "/v/Tasks",
    name: "Tasks",
    type: "database",
    children: [file("row", "/v/Tasks/row.md")],
  },
  { id: "folder", path: "/v/Folder", name: "folder", type: "folder", children: [] },
  file("free", "/v/free.md"),
]
const issue: RecoveryIssue = {
  id: "j",
  kind: "blocking",
  operation: "relationValue",
  unreadable: false,
  databases: ["Tasks"],
  databaseIds: [DB],
  allDatabases: false,
  location: "x",
  savedAtMs: null,
}

const onDelete = vi.fn()
const onMoveItem = vi.fn()
const said = () => useTreeMessageStore.getState().message

async function setup() {
  const view = render(
    <SidebarTree
      items={TREE}
      selectedId={null}
      onSelect={() => {}}
      onDelete={onDelete}
      onRename={async () => ({ status: "renamed" })}
      onMoveItem={onMoveItem}
    />,
  )
  await waitFor(() => expect(storage.listRecoveryIssues).toHaveBeenCalled())
  await act(async () => {})
  const row = (id: string) =>
    view.container.querySelector<HTMLElement>(`[data-tree-item-id="${id}"]`)!
  return { ...view, row }
}

beforeEach(async () => {
  await i18n.changeLanguage("en")
  resetRecoveryHold()
  onDelete.mockReset()
  onMoveItem.mockReset()
  useTreeMessageStore.getState().dismiss()
  storage.listRecoveryIssues.mockResolvedValue([issue])
  useVaultStore.setState({ vault: "/v" })
  useDatabaseStore.getState().reset(1)
  useDatabaseStore
    .getState()
    .setCatalog([{ databaseId: DB, attachedNoteId: null, title: "Tasks" } as DatabaseSummary])
})
afterEach(() => {
  cleanup()
  useDatabaseStore.getState().reset(null)
  useVaultStore.setState({ vault: null })
})

describe("keys on a held item", () => {
  it("does not open the rename field on F2, and says why", async () => {
    const { row, container } = await setup()
    fireEvent.keyDown(row("row"), { key: "F2" })
    expect(container.querySelector("input[aria-invalid], .amby-tree-row input")).toBeNull()
    expect(said()?.titleKey).toBe("notices.tree.renameFailed")
    expect(said()?.lineKey).toBe("notices.tree.moveHeld")
    expect(i18n.t("notices.tree.renameFailed", { name: "row" })).toContain("row")
  })

  it.each([{ key: "Delete" }, { key: "Backspace", metaKey: true }])(
    "does not start a deletion on $key, and says why",
    async (event) => {
      const { row } = await setup()
      fireEvent.keyDown(row("row"), event)
      expect(onDelete).not.toHaveBeenCalled()
      expect(said()?.lineKey).toBe("notices.tree.deleteHeld")
    },
  )

  it("leaves a free page as it was", async () => {
    const { row } = await setup()
    fireEvent.keyDown(row("free"), { key: "Delete" })
    expect(onDelete).toHaveBeenCalledWith("free")
    expect(said()).toBeNull()
  })
})

describe("a drag with a held item", () => {
  async function drag(from: string, to: string) {
    const view = await setup()
    const target = view.row(to).closest("[data-drag-target]") ?? view.row(to)
    document.elementFromPoint = () => target
    await act(async () => {
      fireEvent.pointerDown(view.row(from), { button: 0, clientX: 0, clientY: 0 })
    })
    await act(async () => {
      fireEvent.pointerMove(document, { clientX: 40, clientY: 40 })
    })
    await act(async () => {
      fireEvent.pointerUp(document, { clientX: 40, clientY: 40 })
    })
  }

  it.each([
    ["a held page out", "row", "folder"],
    ["a free page in", "free", DB],
  ])("does not move %s, and says why", async (_what, from, to) => {
    await drag(from, to)
    expect(onMoveItem).not.toHaveBeenCalled()
    expect(said()?.titleKey).toBe("notices.tree.moveFailed")
    expect(said()?.lineKey).toBe("notices.tree.moveHeld")
  })

  it("still moves what is free", async () => {
    await drag("free", "folder")
    expect(onMoveItem).toHaveBeenCalledWith(["free"], "folder")
    expect(said()).toBeNull()
  })
})
