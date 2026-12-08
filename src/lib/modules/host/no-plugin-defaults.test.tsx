// @vitest-environment happy-dom

import { cleanup, render, screen } from "@testing-library/react"
import { Feather } from "lucide-react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@tanstack/react-virtual", () => ({
  useVirtualizer: ({ count, scrollMargin = 0 }: { count: number; scrollMargin?: number }) => ({
    getTotalSize: () => count * 29,
    getVirtualItems: () =>
      Array.from({ length: count }, (_, index) => ({
        key: index,
        index,
        start: index * 29 + scrollMargin,
      })),
    measureElement: () => {},
    scrollToIndex: () => {},
  }),
}))

import i18n from "@/lib/i18n"
import type { TreeItem } from "@/lib/storage"
import { FilesPanel } from "@/components/workspace/panels/files-panel"
import { usePanelSectionsStore } from "@/components/workspace/panels/panel-sections-store"
import type { PanelRenderProps } from "@/components/workspace/panel-registry"
import { TiptapEditor } from "@/components/workspace/tiptap/TiptapEditor"
import { DATABASES_MODULE_DEFINITION } from "@/components/workspace/database/database-module"
import { ModuleHost, moduleHost } from "./module-host"
import { QuarantineManager, SafeModeState } from "./safe-mode"
import type { ModuleDefinition } from "./sdk"

const workshopLikeTree: TreeItem[] = [
  {
    id: "folder:/vault/Мастерская",
    name: "Мастерская",
    path: "/vault/Мастерская",
    type: "folder",
    children: [{ id: "n1", name: "Сцена 1", path: "/vault/Мастерская/Сцена 1.md", type: "file" }],
  },
  { id: "n2", name: "Обычная заметка", path: "/vault/Обычная заметка.md", type: "file" },
]

function createSamplePluginDefinition(onTaskStop: () => void): ModuleDefinition {
  return {
    manifest: {
      formatVersion: 1,
      id: "amby.sample-plugin",
      name: "Sample Plugin",
      version: "1.0.0",
      publisher: "Amby",
      kind: "official",
      apiVersion: 1,
      minAppVersion: "0.1.10",
      dependencies: { "amby.databases": "^1.0.0" },
      permissions: ["ui-action", "ui-panel", "vault.read"],
    },
    activate: (api) => {
      api.i18n.addResources("ru", { panels: { sample: "Тест" } })
      api.i18n.addResources("en", { panels: { sample: "Sample" } })
      api.commands.register({
        id: "sample",
        labelKey: "amby.sample-plugin:panels.sample",
        icon: Feather,
        kind: "action",
        invoke: () => {},
      })
      api.panels.register({
        id: "creativeTree",
        labelKey: "amby.sample-plugin:panels.sample",
        icon: Feather,
        kind: "view",
        render: () => <div />,
      })
      api.panels.registerFilesView({
        id: "sample-view",
        titleKey: "amby.sample-plugin:panels.sample",
        openLabelKey: "amby.sample-plugin:panels.sample",
        icon: Feather,
        isVisible: () => true,
        render: () => <div />,
      })
      api.panels.registerCreateSection({
        id: "sample-create",
        titleKey: "amby.sample-plugin:panels.sample",
        icon: Feather,
        getOptions: () => [],
      })
      api.panels.registerEmptyTabSection({
        id: "sample-empty",
        titleKey: "amby.sample-plugin:panels.sample",
        actions: [],
      })
      api.treeDecorations.register({
        id: "sample-tree",
        decorateTree: (items) => items,
      })
      api.tabKinds.register({
        kind: "creative",
        isVirtual: true,
        render: () => <div />,
      })
      api.editorExtensions.register({
        id: "sample-editor",
        TiptapPluginBridge: () => null,
        NoteProvider: ({ children }) => <>{children}</>,
        EditorFrame: ({ children }) => <>{children}</>,
        NoteTrail: () => null,
      })
      api.tasks.register({
        id: "sample:sync",
        moduleId: "amby.sample-plugin",
        stop: onTaskStop,
      })
    },
  }
}

describe("no-plugin defaults and plugin contribution round trip", () => {
  beforeEach(async () => {
    await i18n.changeLanguage("ru")
    localStorage.clear()
    await moduleHost.deactivateModule("amby.creative")
    usePanelSectionsStore.setState({ view: "tree", settingsOpen: false, hidden: [] })
  })

  afterEach(async () => {
    cleanup()
    await moduleHost.deactivateModule("amby.creative")
  })

  it("shows plain folders and no Workshop button or view in FilesPanel without the plugin", () => {
    usePanelSectionsStore.setState({ view: "workshop" })
    const decorated = moduleHost.treeDecorations.decorateTree(workshopLikeTree, {
      vault: "/vault",
    })
    expect(decorated).toBe(workshopLikeTree)

    const { container } = render(
      <FilesPanel
        {...({
          treeItems: workshopLikeTree,
          fileTreeItems: decorated,
          selectedId: null,
          vault: "/vault",
          onSelect: vi.fn(),
          onOpenVault: vi.fn(),
          favorites: new Set<string>(),
          favoritesEnabled: true,
        } as unknown as PanelRenderProps)}
      />,
    )

    expect(screen.queryByRole("button", { name: "Открыть творческую мастерскую" })).toBeNull()
    expect(container.querySelector('[data-help-target="workshop"]')).toBeNull()
    expect(container.querySelector('[role="tree"]')).not.toBeNull()
    expect(screen.getByText("Мастерская")).toBeTruthy()
    expect(screen.getByText("Обычная заметка")).toBeTruthy()
    expect(container.querySelector(".lucide-feather")).toBeNull()
  })

  it("renders TiptapEditor as plain text with no mention extension when no plugin is active", () => {
    expect(moduleHost.editorExtensions.getTiptapPluginBridges()).toEqual([])
    const { container } = render(
      <TiptapEditor value="Потом Кея увидел у Дома у реки." onChange={vi.fn()} />,
    )
    expect(container.querySelector("[data-entity-id]")).toBeNull()
    expect(container.querySelector(".amby-entity-name")).toBeNull()
  })

  it("registers all plugin contributions on activate and removes them all on deactivate", async () => {
    const onTaskStop = vi.fn()
    const host = new ModuleHost({
      quarantine: new QuarantineManager(),
      safeMode: new SafeModeState(),
    })
    host.registerModule(DATABASES_MODULE_DEFINITION)
    host.registerModule(createSamplePluginDefinition(onTaskStop))

    expect(await host.activateModule("amby.databases", "/vault")).toBe(true)
    expect(await host.activateModule("amby.sample-plugin", "/vault")).toBe(true)

    expect(i18n.hasResourceBundle("ru", "amby.sample-plugin")).toBe(true)
    expect(i18n.hasResourceBundle("en", "amby.sample-plugin")).toBe(true)
    expect(host.commands.getCommand("sample")).toBeDefined()
    expect(host.panels.getPanel("creativeTree")).toBeDefined()
    expect(host.panels.getFilesViews().map((v) => v.id)).toContain("sample-view")
    expect(host.panels.getCreateSections().length).toBeGreaterThan(0)
    expect(host.panels.getEmptyTabSections().length).toBeGreaterThan(0)
    expect(host.treeDecorations.getProviders().length).toBeGreaterThan(0)
    expect(host.tabKinds.get("creative")).toBeDefined()
    expect(host.editorExtensions.getTiptapPluginBridges().length).toBeGreaterThan(0)
    expect(host.editorExtensions.getEditorFrames().length).toBeGreaterThan(0)
    expect(host.editorExtensions.getNoteProviders().length).toBeGreaterThan(0)
    expect(host.editorExtensions.getNoteTrails().length).toBeGreaterThan(0)
    expect(host.tasks.getActiveTasks().some((task) => task.moduleId === "amby.sample-plugin")).toBe(
      true,
    )

    await host.deactivateModule("amby.sample-plugin")

    expect(onTaskStop).toHaveBeenCalledTimes(1)
    expect(i18n.hasResourceBundle("ru", "amby.sample-plugin")).toBe(false)
    expect(i18n.hasResourceBundle("en", "amby.sample-plugin")).toBe(false)
    expect(host.commands.getCommand("sample")).toBeUndefined()
    expect(host.panels.getPanel("creativeTree")).toBeUndefined()
    expect(host.panels.getFilesViews()).toEqual([])
    expect(host.panels.getCreateSections()).toEqual([])
    expect(host.panels.getEmptyTabSections()).toEqual([])
    expect(host.treeDecorations.getProviders()).toEqual([])
    expect(host.tabKinds.get("creative")).toBeUndefined()
    expect(host.editorExtensions.getTiptapPluginBridges()).toEqual([])
    expect(host.editorExtensions.getEditorFrames()).toEqual([])
    expect(host.editorExtensions.getNoteProviders()).toEqual([])
    expect(host.editorExtensions.getNoteTrails()).toEqual([])
    expect(host.tasks.getActiveTasks().some((task) => task.moduleId === "amby.sample-plugin")).toBe(
      false,
    )
  })
})
