// @vitest-environment happy-dom
// The tree does not offer what the core refuses for a database held by an unfinished recovery: rename,
// archive and delete of the database, of its pages and of a folder around it. The rest stays.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import i18n from "@/lib/i18n"
import type { DatabaseSummary, RecoveryIssue, TreeItem } from "@/lib/storage"

const storage = vi.hoisted(() => ({ listRecoveryIssues: vi.fn() }))
vi.mock("@/lib/storage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/storage")>()),
  ...storage,
}))
vi.mock("@tanstack/react-virtual", () => {
  let count = 0
  return {
    measureElement: () => 0,
    observeElementRect: () => undefined,
    useVirtualizer: (options: { count: number }) => {
      count = options.count
      return {
        getTotalSize: () => count * 29,
        getVirtualItems: () =>
          Array.from({ length: count }, (_, index) => ({ key: index, index, start: index * 29 })),
        measureElement: () => {},
        scrollToIndex: () => {},
      }
    },
  }
})

import { useVaultStore } from "../use-vault-store"
import { useDatabaseStore } from "../database/database-store"
import { applyRecoveryIssues, resetRecoveryHold } from "../database/recovery-hold"
import { SidebarTree } from "./sidebar-tree"

const DB = "01J00000000000000000000010"
const file = (id: string, path: string): TreeItem => ({ id, path, name: id, type: "file" })
const TREE: TreeItem[] = [
  {
    id: "outer",
    path: "/v/Outer",
    name: "outer",
    type: "folder",
    children: [
      {
        id: DB,
        path: "/v/Outer/Tasks",
        name: "Tasks",
        type: "database",
        children: [file("row", "/v/Outer/Tasks/row.md")],
      },
    ],
  },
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
  location: ".amby/recovery/database_relations/op.json",
  savedAtMs: null,
}
const summary = { databaseId: DB, attachedNoteId: null, title: "Tasks" } as DatabaseSummary

const open = (container: HTMLElement, id: string) =>
  fireEvent.contextMenu(container.querySelector(`[data-tree-item-id="${id}"]`)!)
const item = (key: string) => screen.queryByRole("menuitem", { name: i18n.t(key) })
const tree = () => (
  <SidebarTree
    items={TREE}
    selectedId={null}
    onSelect={() => {}}
    onDelete={() => {}}
    onRename={async () => ({ status: "renamed" })}
    onOpenInNewTab={() => {}}
    onCloneFile={() => {}}
    onAttachLayer={() => {}}
  />
)

beforeEach(async () => {
  await i18n.changeLanguage("en")
  resetRecoveryHold()
  storage.listRecoveryIssues.mockResolvedValue([issue])
  useVaultStore.setState({ vault: "/v" })
  useDatabaseStore.getState().reset(1)
  useDatabaseStore.getState().setCatalog([summary])
})
afterEach(() => {
  cleanup()
  useDatabaseStore.getState().reset(null)
  useVaultStore.setState({ vault: null })
})

describe("the menu of the tree for a held database", () => {
  it.each(["row", DB, "outer"])("offers no rename, archive or delete on %s", async (id) => {
    const { container } = render(tree())
    await waitFor(() => expect(storage.listRecoveryIssues).toHaveBeenCalledWith("/v"))
    await Promise.resolve()
    open(container, id)
    await screen.findByRole("menu")
    await waitFor(() => expect(item("tree.rename")).toBeNull())
    expect(item("tree.archive")).toBeNull()
    expect(item("tree.delete")).toBeNull()
    expect(item("tree.attach")).toBeNull()
    if (id !== "outer") expect(item("tree.openInNewTab")).not.toBeNull()
    if (id === "row") expect(item("tree.clone")).not.toBeNull()
  })

  it("leaves a page outside it alone, and gives everything back after recovery", async () => {
    const { container } = render(tree())
    await waitFor(() => expect(storage.listRecoveryIssues).toHaveBeenCalled())
    open(container, "free")
    await screen.findByRole("menu")
    expect(item("tree.delete")).not.toBeNull()
    expect(item("tree.attach")).not.toBeNull()
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" })
    applyRecoveryIssues("/v", [])
    open(container, "row")
    await waitFor(() => expect(item("tree.delete")).not.toBeNull())
    expect(item("tree.rename")).not.toBeNull()
  })
})
