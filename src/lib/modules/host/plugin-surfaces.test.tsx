// @vitest-environment happy-dom
import { render, screen } from "@testing-library/react"
import { FileText } from "lucide-react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { EditorTarget } from "./editor-targets"
import { ModuleHost } from "./module-host"
import type { PluginWorkspaceService } from "./plugin-surfaces"
import type { ExtensionApi, TabRenderHost } from "./sdk"

const code = (value: string) => expect.objectContaining({ code: value })
const manifest = (id: string) => ({
  formatVersion: 1,
  id,
  name: "Test",
  version: "1.0.0",
  publisher: "Test",
  kind: "official" as const,
  minAppVersion: "0.1.0",
  permissions: [],
})

async function setup(vault: string | null = "/vault") {
  const host = new ModuleHost()
  const workspace = {
    openTab: vi.fn<PluginWorkspaceService["openTab"]>(),
    openPanel: vi.fn<PluginWorkspaceService["openPanel"]>(),
  }
  host.setWorkspaceService(workspace)
  const start = async (id: string) => {
    let api: ExtensionApi | undefined
    host.registerModule({
      manifest: manifest(id),
      activate: (given) => {
        api = given
      },
    })
    expect(await host.activateModule(id, vault)).toBe(true)
    return api!
  }
  return { host, workspace, start, api: await start("amby.creative") }
}

const panel = { id: "main", title: () => "Reports", icon: FileText, render: () => <p>Panel</p> }
const tab = {
  id: "report",
  title: (key: string) => `Report ${key}`,
  icon: FileText,
  render: (key: string) => <p>Body of {key}</p>,
}

describe("panels of a plugin", () => {
  it("adds a scoped panel, opens it and removes it with the plugin", async () => {
    const { host, workspace, api } = await setup()
    api.panels.registerPanel({ ...panel, side: "left" })
    const definition = host.panels.getPanel("amby.creative:main")!
    expect(definition).toMatchObject({ side: "left", kind: "view" })
    expect(definition.title?.()).toBe("Reports")
    render(<>{definition.render({} as never)}</>)
    expect(screen.getByText("Panel").closest("[data-amby-plugin]")).not.toBeNull()

    api.panels.open("main")
    expect(workspace.openPanel).toHaveBeenCalledWith("amby.creative:main")
    expect(() => api.panels.open("other")).toThrow(code("invalidArgument"))
    expect(() => api.panels.registerPanel(panel)).toThrow(code("invalidArgument"))

    await host.deactivateModule("amby.creative")
    expect(host.panels.getPanel("amby.creative:main")).toBeUndefined()
    expect(() => api.panels.open("main")).toThrow(code("cancelled"))
  })

  it("refuses ids that could reach a panel of the app and survives a title that throws", async () => {
    const { host, api } = await setup()
    for (const id of ["", "a:b", "../files", "a b"]) {
      expect(() => api.panels.registerPanel({ ...panel, id })).toThrow(code("invalidArgument"))
    }
    api.panels.registerPanel({
      ...panel,
      title: () => {
        throw new Error("broken")
      },
    })
    expect(host.panels.getPanel("amby.creative:main")?.title?.()).toBe("main")
  })
})

describe("tabs of a plugin", () => {
  it("opens a tab by key and finds it again from the history", async () => {
    const { host, workspace, api } = await setup()
    api.tabs.register(tab)
    api.tabs.open("report", { key: "Отчёт/1 %", newTab: true })
    const [target, newTab] = workspace.openTab.mock.calls[0]
    expect(newTab).toBe(true)
    expect(target).toMatchObject({ kind: "amby.creative:report", title: "Report Отчёт/1 %" })
    expect(host.tabKinds.resolveHistoryTarget(target.fileId, ((k: string) => k) as never)).toEqual(
      target,
    )
    expect(host.tabKinds.isVirtualKind(target.kind)).toBe(true)

    const body = host.tabKinds
      .get(target.kind)!
      .render({ tab: { ...target, key: "t" } } as unknown as TabRenderHost)
    render(<>{body}</>)
    expect(screen.getByText("Body of Отчёт/1 %")).toBeTruthy()
  })

  it("keeps two plugins with the same id apart", async () => {
    const { host, workspace, api, start } = await setup()
    const second = await start("amby.excalidraw-two")
    api.tabs.register(tab)
    second.tabs.register({ ...tab, title: "Second" })
    second.tabs.open("report")
    const [target] = workspace.openTab.mock.calls[0]
    expect(target).toMatchObject({ kind: "amby.excalidraw-two:report", title: "Second" })
    expect(host.tabKinds.resolveHistoryTarget(target.fileId, ((k: string) => k) as never)).toEqual(
      target,
    )
  })

  it("refuses a bad key, an unknown tab and a window without a vault", async () => {
    const { workspace, api } = await setup()
    api.tabs.register(tab)
    expect(() => api.tabs.open("other")).toThrow(code("invalidArgument"))
    expect(() => api.tabs.open("report", { key: "x".repeat(513) })).toThrow(code("invalidArgument"))
    expect(() => api.tabs.open("report", { key: "\ud800" })).toThrow(code("invalidArgument"))
    expect(workspace.openTab).not.toHaveBeenCalled()

    const closed = await setup(null)
    closed.api.tabs.register(tab)
    expect(() => closed.api.tabs.open("report")).toThrow(code("unavailable"))
  })
})

describe("menus of a plugin", () => {
  const note = { noteId: "n1", path: "a/b.md" }

  it("asks each item whether it is shown; a broken one is left out", async () => {
    const { host, api } = await setup()
    const run = vi.fn()
    api.menus.register({ place: "note", id: "always", title: "Always", run })
    api.menus.register({
      place: "note",
      id: "other",
      title: "Other",
      isVisible: ({ path }) => path.startsWith("c/"),
      run,
    })
    api.menus.register({
      place: "note",
      id: "broken",
      title: "Broken",
      isVisible: () => {
        throw new Error("broken")
      },
      run,
    })
    // The same id in another menu is another item.
    api.menus.register({ place: "selection", id: "always", title: "Selection", run })
    expect(host.pluginMenus.noteItems(note).map((item) => item.id)).toEqual(["always"])
    expect(host.pluginMenus.selectionItems()).toHaveLength(1)
    expect(() => api.menus.register({ place: "note", id: "always", title: "Again", run })).toThrow(
      code("invalidArgument"),
    )
    expect(() =>
      api.menus.register({ place: "attachment" as never, id: "x", title: "X", run }),
    ).toThrow(code("invalidArgument"))

    await host.deactivateModule("amby.creative")
    expect(host.pluginMenus.noteItems(note)).toEqual([])
    expect(host.pluginMenus.selectionItems()).toEqual([])
  })

  it("stops writing at the place of the selection when the plugin is turned off", async () => {
    const { guardEditorTarget } = await import("./editor-targets")
    const { host, api } = await setup()
    api.menus.register({ place: "selection", id: "s", title: "S", run: () => {} })
    const [item] = host.pluginMenus.selectionItems()
    const place: EditorTarget = {
      noteId: "n1",
      insertText: vi.fn(() => "inserted" as const),
      release: vi.fn(),
    }
    const target = guardEditorTarget(place, item.lifetime)
    expect(target.insertText("a\r\nb")).toBe("inserted")
    expect(place.insertText).toHaveBeenCalledWith("a\nb")
    await host.deactivateModule("amby.creative")
    expect(target.insertText("late")).toBe("targetGone")
    expect(place.release).toHaveBeenCalledOnce()
  })
})

describe("events for a plugin", () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())
  const saved = { noteId: "n1", path: "a.md" }

  it("arrives later, each listener with its own copy, and one failure stops nobody", async () => {
    const { host, api } = await setup()
    const seen: string[] = []
    api.events.on("noteSaved", (event) => {
      event.path = "changed"
      throw new Error("broken")
    })
    api.events.on("noteSaved", async (event) => void seen.push(event.path))
    host.pluginEvents.emit("noteSaved", saved)
    expect(seen).toEqual([])
    await vi.runAllTimersAsync()
    expect(seen).toEqual(["a.md"])
    expect(saved.path).toBe("a.md")
    expect(() => api.events.on("noteDeleted" as never, () => {})).toThrow(code("invalidArgument"))
  })

  it("says nothing after the plugin was turned off, even if the event was on its way", async () => {
    const { host, api } = await setup()
    const listener = vi.fn()
    api.events.on("vaultChanged", listener)
    host.pluginEvents.emit("vaultChanged", { paths: ["a.md"] })
    await host.deactivateModule("amby.creative")
    await vi.runAllTimersAsync()
    expect(listener).not.toHaveBeenCalled()
  })
})
