import { describe, expect, it, vi } from "vitest"
import type { TreeItem } from "@/lib/storage"
import { ModuleHost } from "./module-host"
import {
  EditorExtensionRegistry,
  PanelContributionRegistry,
  TabKindRegistry,
  TreeDecorationRegistry,
  WorkspaceEventRegistry,
} from "./registries"
import { QuarantineManager, SafeModeState } from "./safe-mode"
import type { ModuleDefinition } from "./sdk"

const sampleTree: TreeItem[] = [
  {
    id: "folder:/vault/Novel",
    name: "Novel",
    path: "/vault/Novel",
    type: "folder",
    children: [
      { id: "n1", name: "Scene 1", path: "/vault/Novel/Scene 1.md", type: "file" },
      { id: "n2", name: "Chapter A", path: "/vault/Novel/Chapter A.md", type: "file" },
    ],
  },
  { id: "n3", name: "Plain Note", path: "/vault/Plain Note.md", type: "file" },
]

describe("TreeDecorationRegistry", () => {
  it("leaves tree items completely untouched when no provider is registered", () => {
    const registry = new TreeDecorationRegistry()
    expect(registry.decorateTree(sampleTree, { vault: "/vault" })).toBe(sampleTree)
    expect(registry.getContextMenuItems(sampleTree[0], { vault: "/vault" })).toEqual([])
    expect(registry.getRevealTarget("/vault")).toBeNull()
  })

  it("applies per-item icon, label, sortGroup, extraChildren, hidden, and context menu items, and restores defaults on unregister", () => {
    const registry = new TreeDecorationRegistry()
    const onMenu = vi.fn()
    const extraChild: TreeItem = {
      id: "virtual:outline",
      name: "Outline",
      path: "/vault/Novel/__outline",
      type: "file",
    }

    const unregister = registry.register(
      {
        id: "test-deco",
        decorateItem: (item) => {
          if (item.id === "folder:/vault/Novel") {
            return {
              icon: "icon:feather",
              statusIcon: "icon:feather",
              label: "My Novel",
              extraChildren: [extraChild],
              contextMenuItems: [{ id: "open-novel", label: "Open Novel", onSelect: onMenu }],
            }
          }
          if (item.id === "n2") return { sortGroup: -1 }
          if (item.id === "n3") return { hidden: true }
          return null
        },
      },
      "amby.test",
    )

    const decorated = registry.decorateTree(sampleTree, { vault: "/vault" })
    expect(decorated).toHaveLength(1)
    expect(decorated[0].name).toBe("My Novel")
    expect(decorated[0].icon).toBe("icon:feather")
    expect(decorated[0].statusIcon).toBe("icon:feather")
    // sortGroup -1 puts n2 before n1, and extraChild is appended
    expect(decorated[0].children?.map((c) => c.id)).toEqual(["n2", "n1", "virtual:outline"])

    const menuItems = registry.getContextMenuItems(sampleTree[0], { vault: "/vault" })
    expect(menuItems).toHaveLength(1)
    menuItems[0].onSelect(sampleTree[0])
    expect(onMenu).toHaveBeenCalledWith(sampleTree[0])

    unregister()
    expect(registry.decorateTree(sampleTree, { vault: "/vault" })).toBe(sampleTree)
    expect(registry.getContextMenuItems(sampleTree[0], { vault: "/vault" })).toEqual([])
  })

  it("notifies subscribers when providers register, unregister, or emit internal changes", () => {
    const registry = new TreeDecorationRegistry()
    const listener = vi.fn()
    const unsub = registry.subscribe(listener)

    const holder: { listener: (() => void) | null } = { listener: null }
    registry.register(
      {
        id: "reactive",
        subscribe: (fn) => {
          holder.listener = fn
          return () => {
            holder.listener = null
          }
        },
      },
      "amby.test",
    )
    expect(listener).toHaveBeenCalledTimes(1)

    holder.listener?.()
    expect(listener).toHaveBeenCalledTimes(2)

    registry.unregisterAllForModule("amby.test")
    expect(listener).toHaveBeenCalledTimes(3)
    expect(holder.listener).toBeNull()
    unsub()
  })
})

describe("PanelContributionRegistry extensions", () => {
  it("registers and unregisters files-panel views, create sections, empty-tab sections, and dock visibility", () => {
    const registry = new PanelContributionRegistry()
    expect(registry.getFilesViews()).toEqual([])
    expect(registry.getCreateSections()).toEqual([])
    expect(registry.getEmptyTabSections()).toEqual([])
    expect(registry.isDockVisible("unknown")).toBe(true)

    let inDock = false
    const dummyIcon = () => null

    registry.register(
      {
        id: "creativeTree",
        labelKey: "panels.creativeTree",
        icon: dummyIcon,
        kind: "view",
        legacyIds: ["creative"],
        isDockVisible: () => inDock,
        render: () => null,
      },
      "amby.creative",
    )
    registry.registerFilesView(
      {
        id: "workshop",
        titleKey: "filesPanel.sectionWorkshop",
        openLabelKey: "filesPanel.viewWorkshop",
        icon: dummyIcon,
        isVisible: () => !inDock,
        render: () => null,
      },
      "amby.creative",
    )
    registry.registerCreateSection(
      {
        id: "workshop",
        titleKey: "filesPanel.sectionWorkshop",
        icon: dummyIcon,
        getOptions: () => [],
      },
      "amby.creative",
    )
    registry.registerEmptyTabSection(
      {
        id: "creative",
        titleKey: "docEditor.empty.creative",
        actions: [],
      },
      "amby.creative",
    )

    expect(registry.isDockVisible("creativeTree")).toBe(false)
    expect(registry.resolvePanelId("creative")).toEqual({ panelId: "creativeTree", visible: false })
    expect(registry.getVisibleFilesViews().map((v) => v.id)).toEqual(["workshop"])

    inDock = true
    expect(registry.isDockVisible("creativeTree")).toBe(true)
    expect(registry.resolvePanelId("creative")).toEqual({ panelId: "creativeTree", visible: true })
    expect(registry.getVisibleFilesViews()).toEqual([])

    registry.unregisterAllForModule("amby.creative")
    expect(registry.getAllPanels()).toEqual([])
    expect(registry.getFilesViews()).toEqual([])
    expect(registry.getCreateSections()).toEqual([])
    expect(registry.getEmptyTabSections()).toEqual([])
    expect(registry.resolvePanelId("creative")).toBeNull()
  })
})

describe("TabKindRegistry", () => {
  it("resolves history targets, link targets, and tab icons, and clears on unregister", () => {
    const registry = new TabKindRegistry()
    expect(registry.get("creative")).toBeUndefined()
    expect(registry.resolveHistoryTarget("creative:w1", ((k: string) => k) as never)).toBeNull()

    registry.register(
      {
        kind: "creative",
        isVirtual: true,
        resolveHistoryTarget: (fileId) =>
          fileId.startsWith("creative:") ? { kind: "creative", fileId, title: "Workshop" } : null,
        resolveLinkTarget: (uri) =>
          uri.startsWith("creative://")
            ? {
                kind: "creative",
                fileId: `creative:${uri.slice("creative://".length)}`,
                title: "Workshop",
              }
            : null,
        getTabIcon: () => ({ icon: "feather" }),
        render: () => null,
      },
      "amby.creative",
    )

    expect(registry.isVirtualKind("creative")).toBe(true)
    expect(registry.resolveHistoryTarget("creative:w1", ((k: string) => k) as never)).toEqual({
      kind: "creative",
      fileId: "creative:w1",
      title: "Workshop",
    })
    expect(registry.resolveLinkTarget("creative://w1", ((k: string) => k) as never)).toEqual({
      kind: "creative",
      fileId: "creative:w1",
      title: "Workshop",
    })
    expect(
      registry.getTabIcon({
        key: "t1",
        kind: "creative",
        fileId: "creative:w1",
        title: "Workshop",
        history: [],
        historyIndex: 0,
      }),
    ).toEqual({ icon: "feather" })

    registry.unregisterAllForModule("amby.creative")
    expect(registry.get("creative")).toBeUndefined()
    expect(registry.isVirtualKind("creative")).toBe(false)
    expect(registry.resolveHistoryTarget("creative:w1", ((k: string) => k) as never)).toBeNull()
  })
})

describe("EditorExtensionRegistry", () => {
  it("returns empty defaults with no plugin and registers/unregisters extensions cleanly", () => {
    const registry = new EditorExtensionRegistry()
    expect(registry.getTiptapExtensions()).toEqual([])
    expect(registry.getTiptapPluginBridges()).toEqual([])
    expect(registry.getCodeMirrorExtensions()).toEqual([])
    expect(registry.getNoteProviders()).toEqual([])
    expect(registry.getEditorFrames()).toEqual([])
    expect(registry.getNoteTrails()).toEqual([])
    expect(registry.getHiddenDatabasePropertyIds("db-1")).toEqual(new Set())

    const DummyBridge = () => null
    const DummyProvider = ({ children }: { noteId: string | null; children: React.ReactNode }) =>
      children
    const DummyFrame = () => null
    const DummyTrail = () => null

    registry.register(
      {
        id: "creative-editor",
        TiptapPluginBridge: DummyBridge,
        NoteProvider: DummyProvider,
        EditorFrame: DummyFrame,
        NoteTrail: DummyTrail,
        getHiddenDatabasePropertyIds: (dbId) => (dbId === "db-1" ? ["prop-format"] : []),
      },
      "amby.creative",
    )

    expect(registry.getTiptapPluginBridges()).toHaveLength(1)
    expect(registry.getNoteProviders()).toHaveLength(1)
    expect(registry.getEditorFrames()).toHaveLength(1)
    expect(registry.getNoteTrails()).toHaveLength(1)
    expect(registry.getHiddenDatabasePropertyIds("db-1")).toEqual(new Set(["prop-format"]))
    expect(registry.getHiddenDatabasePropertyIds("db-2")).toEqual(new Set())

    registry.unregisterAllForModule("amby.creative")
    expect(registry.getTiptapPluginBridges()).toEqual([])
    expect(registry.getNoteProviders()).toEqual([])
    expect(registry.getEditorFrames()).toEqual([])
    expect(registry.getNoteTrails()).toEqual([])
    expect(registry.getHiddenDatabasePropertyIds("db-1")).toEqual(new Set())
  })
})

describe("WorkspaceEventRegistry", () => {
  it("delivers path-move events to active listeners and unsubscribes on module cleanup", () => {
    const registry = new WorkspaceEventRegistry()
    const onMoved = vi.fn()
    registry.onPathsMoved(onMoved, "amby.creative")

    registry.emitPathsMoved("/vault", [{ oldPath: "/vault/a", newPath: "/vault/b" }])
    expect(onMoved).toHaveBeenCalledTimes(1)

    registry.unregisterAllForModule("amby.creative")
    registry.emitPathsMoved("/vault", [{ oldPath: "/vault/b", newPath: "/vault/c" }])
    expect(onMoved).toHaveBeenCalledTimes(1)
  })
})

describe("ModuleHost contribution round trip", () => {
  it("exposes all contribution points on ExtensionApi and unregisters every one on deactivate", async () => {
    const host = new ModuleHost({
      quarantine: new QuarantineManager(),
      safeMode: new SafeModeState(),
    })
    const stopTask = vi.fn()
    const onMoved = vi.fn()
    const dummyIcon = () => null

    const def: ModuleDefinition = {
      manifest: {
        formatVersion: 1,
        id: "amby.sample",
        name: "Sample",
        version: "1.0.0",
        publisher: "Amby",
        kind: "official",
        minAppVersion: "0.1.5",
        permissions: ["vault.read"],
      },
      activate: (api) => {
        api.treeDecorations.register({ id: "sample-tree" })
        api.panels.register({
          id: "creativeTree",
          labelKey: "panels.creativeTree",
          icon: dummyIcon,
          kind: "view",
          render: () => null,
        })
        api.panels.registerFilesView({
          id: "sample-view",
          titleKey: "sample.title",
          openLabelKey: "sample.open",
          icon: dummyIcon,
          render: () => null,
        })
        api.panels.registerCreateSection({
          id: "sample-create",
          titleKey: "sample.title",
          icon: dummyIcon,
          getOptions: () => [],
        })
        api.panels.registerEmptyTabSection({
          id: "sample-empty",
          titleKey: "sample.title",
          actions: [],
        })
        api.tabKinds.register({
          kind: "creative",
          isVirtual: true,
          render: () => null,
        })
        api.editorExtensions.register({
          id: "sample-editor",
          getHiddenDatabasePropertyIds: () => ["p1"],
        })
        api.workspaceEvents.onPathsMoved(onMoved)
        api.tasks.register({ id: "sample-task", moduleId: "amby.sample", stop: stopTask })
      },
    }

    host.registerModule(def)
    expect(await host.activateModule("amby.sample", "/vault")).toBe(true)

    expect(host.treeDecorations.getProviders()).toHaveLength(1)
    expect(host.panels.getAllPanels()).toHaveLength(1)
    expect(host.panels.getFilesViews()).toHaveLength(1)
    expect(host.panels.getCreateSections()).toHaveLength(1)
    expect(host.panels.getEmptyTabSections()).toHaveLength(1)
    expect(host.tabKinds.get("creative")).toBeDefined()
    expect(host.editorExtensions.getHiddenDatabasePropertyIds("any")).toEqual(new Set(["p1"]))
    host.workspaceEvents.emitPathsMoved("/vault", [])
    expect(onMoved).toHaveBeenCalledTimes(1)

    await host.deactivateModule("amby.sample")

    expect(host.treeDecorations.getProviders()).toEqual([])
    expect(host.panels.getAllPanels()).toEqual([])
    expect(host.panels.getFilesViews()).toEqual([])
    expect(host.panels.getCreateSections()).toEqual([])
    expect(host.panels.getEmptyTabSections()).toEqual([])
    expect(host.tabKinds.get("creative")).toBeUndefined()
    expect(host.editorExtensions.getHiddenDatabasePropertyIds("any")).toEqual(new Set())
    expect(stopTask).toHaveBeenCalledTimes(1)
    host.workspaceEvents.emitPathsMoved("/vault", [])
    expect(onMoved).toHaveBeenCalledTimes(1)
  })
})
