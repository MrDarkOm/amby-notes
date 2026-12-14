// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import "@/lib/i18n"
import { FolderView } from "./folder-view"
import type { TreeItem } from "./sidebar-tree"

afterEach(cleanup)

describe("folder view cards", () => {
  it("says what each item is: a note, a database, a sketch or a canvas", () => {
    const folder = {
      id: "f",
      path: "/v/f",
      name: "f",
      type: "folder",
      children: [
        { id: "n", path: "/v/f/Tasks.md", name: "Tasks.md", type: "file" },
        { id: "d", path: "/v/f/Buy", name: "Buy", type: "database" },
        { id: "s", path: "/v/f/Draw.excalidraw", name: "Draw", type: "sketch" },
        { id: "c", path: "/v/f/Board.canvas", name: "Board", type: "canvas" },
      ],
    } as TreeItem
    render(
      <FolderView
        folder={folder}
        onOpenItem={() => {}}
        onNewNote={() => {}}
        onNewFolder={() => {}}
        onIconChange={() => {}}
      />,
    )
    const kind = (name: string) =>
      screen.getByText(name).parentElement?.querySelector("span:last-child")?.textContent
    expect(kind("Tasks")).toBe("Заметка")
    expect(kind("Buy")).toBe("База данных")
    expect(kind("Draw")).toBe("Набросок")
    expect(kind("Board")).toBe("Canvas")
  })
})

describe("folder view title", () => {
  const folder = {
    id: "folder:/v/Языки",
    path: "/v/Языки",
    name: "Языки",
    type: "folder",
    children: [],
  } as TreeItem
  const view = (onRename: (id: string, name: string) => Promise<never> | Promise<unknown>) =>
    render(
      <FolderView
        folder={folder}
        onOpenItem={() => {}}
        onNewNote={() => {}}
        onNewFolder={() => {}}
        onIconChange={() => {}}
        onRename={onRename as never}
      />,
    )

  it("renames the folder when a new name is typed and Enter is pressed", async () => {
    const onRename = vi.fn(async () => ({ status: "renamed" as const }))
    view(onRename)
    const field = screen.getByRole("textbox", { name: "Языки" })
    fireEvent.change(field, { target: { value: "Языки2" } })
    fireEvent.keyDown(field, { key: "Enter" })
    await waitFor(() => expect(onRename).toHaveBeenCalledWith("folder:/v/Языки", "Языки2"))
  })

  it("stays the page heading under the folder's name", () => {
    view(vi.fn())
    expect(screen.getByRole("heading", { level: 1, name: "Языки" })).toBeTruthy()
  })

  it("keeps the typed name and says why when the name is refused", async () => {
    const onRename = vi.fn(async () => ({ status: "failed" as const, text: "Имя занято" }))
    view(onRename)
    const field = screen.getByRole("textbox", { name: "Языки" })
    fireEvent.change(field, { target: { value: "Daily" } })
    fireEvent.keyDown(field, { key: "Enter" })
    expect(await screen.findByTestId("rename-hint")).toHaveProperty("textContent", "Имя занято")
    expect((field as HTMLInputElement).value).toBe("Daily")
  })
})
