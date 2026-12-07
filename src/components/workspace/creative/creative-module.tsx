import { BookMarked, BookOpen, Feather, Globe2, ListTree } from "lucide-react"
import { PLUGIN_API_VERSION, type ModuleDefinition, type PanelId } from "@amby/plugin-api"
import { creativeKey, creativeT, registerCreativeResources } from "./locales/i18n"
import { creativeLocaleResources } from "./locales/resources"
import { creativeHistoryTarget, creativeTabTarget, parseCreativeFileId } from "./creative-history"
import {
  CreativeNoteTrailAdapter,
  CreativePanelBridge,
  CreativeTabSurface,
} from "./creative-module-surfaces"
import { showWorkshopSection, useCreativeNavStore } from "./creative-nav-store"
import { useWorkshopPlacementStore, workshopPlacement } from "./creative-placement-store"
import { CreativeSettings } from "./creative-settings"
import { useCreativeSettingsStore } from "./creative-settings-store"
import { applyCreativeTree, collectionForFolder } from "./creative-tree-model"
import { CreativeNoteProvider } from "./dossier/creative-note-provider"
import { DossierFrame } from "./dossier/dossier-frame"
import { textStoryOf } from "./dossier/dossier-model"
import { EntityNamesBridge } from "./dossier/entity-names-bridge"
import { startProjectCatalogSync } from "./project-catalog-sync"
import { refreshAfterWorkshopMove, useProjectStore } from "./project-store"
import { resolveProjectTarget } from "./project-tree-model"
import { projectTargetIcon } from "./section-icons"

function combineSubscriptions(
  ...subscribers: Array<(listener: () => void) => () => void>
): (listener: () => void) => () => void {
  return (listener) => {
    const unsubs = subscribers.map((subscribe) => subscribe(listener))
    return () => {
      for (const unsub of unsubs) unsub()
    }
  }
}

function openWorkshopDesk(
  activatePanel: ((panelId: PanelId) => void) | undefined,
  openTab: ((target: ReturnType<typeof creativeTabTarget>) => void) | undefined,
) {
  const workshopId = useProjectStore.getState().catalog?.workshops[0]?.workshopId
  if (workshopId && openTab) {
    openTab(creativeTabTarget(useProjectStore.getState().catalog, creativeT, workshopId))
  } else if (activatePanel) {
    showWorkshopSection(activatePanel)
  }
}

/**
 * Creative Workshop plugin (`amby.creative`).
 * Registers all UI, tree, tab, editor, and background sync behavior exclusively through
 * host contribution points on `ExtensionApi`. Deactivating removes every contribution.
 */
export const CREATIVE_MODULE_DEFINITION: ModuleDefinition = {
  manifest: {
    formatVersion: 1,
    id: "amby.creative",
    name: "Творческая мастерская",
    version: "1.0.0",
    publisher: "Amby",
    kind: "official",
    apiVersion: PLUGIN_API_VERSION,
    minAppVersion: "0.1.10",
    dependencies: {
      "amby.databases": "^1.0.0",
    },
    permissions: [
      "ui-action",
      "ui-panel",
      "read-databases",
      "write-databases",
      "vault.read",
      "vault.write",
    ],
    contributions: {
      commands: ["creative"],
      panels: ["creativeTree"],
    },
  },
  settings: CreativeSettings,
  resources: creativeLocaleResources,
  activate: (api) => {
    registerCreativeResources(api)

    api.commands.register({
      id: "creative",
      labelKey: creativeKey("panels.creative"),
      icon: Feather,
      kind: "action",
      invoke: (context) => {
        if (context.openWorkshop) {
          context.openWorkshop()
          return
        }
        openWorkshopDesk(context.activatePanel, context.openTab)
      },
    })

    api.panels.register({
      id: "creativeTree",
      labelKey: creativeKey("panels.creativeTree"),
      icon: ListTree,
      kind: "view",
      legacyIds: ["creative"],
      isDockVisible: () => workshopPlacement() === "dock",
      subscribeVisibility: (listener) => useWorkshopPlacementStore.subscribe(listener),
      render: (props) => <CreativePanelBridge {...props} />,
    })

    api.panels.registerFilesView({
      id: "workshop",
      titleKey: creativeKey("filesPanel.sectionWorkshop"),
      openLabelKey: creativeKey("filesPanel.viewWorkshop"),
      icon: Feather,
      isVisible: () => workshopPlacement() === "button",
      subscribe: combineSubscriptions(
        (listener) => useWorkshopPlacementStore.subscribe(listener),
        (listener) =>
          useCreativeNavStore.subscribe((state, prev) => {
            if (state.search !== prev.search) listener()
          }),
      ),
      onSearchChange: (value) => useCreativeNavStore.getState().setSearch(value),
      getSearch: () => useCreativeNavStore.getState().search,
      render: (props) => <CreativePanelBridge {...props} />,
    })

    api.panels.registerCreateSection({
      id: "creative",
      titleKey: creativeKey("filesPanel.sectionWorkshop"),
      icon: Feather,
      subscribe: (listener) =>
        useCreativeNavStore.subscribe((state, prev) => {
          if (state.chooserOptions !== prev.chooserOptions) listener()
        }),
      dropdownGroups: {
        reference: {
          dataId: "creative:reference",
          labelKey: creativeKey("newItem.referenceItem"),
          icon: BookMarked,
        },
      },
      getOptions: () =>
        useCreativeNavStore.getState().chooserOptions.map((option) => ({
          id: option.value,
          dataId: `creative:${option.value}`,
          icon: option.icon,
          title: option.title,
          hint: option.hint,
          group: option.group,
          onSelect: () => useCreativeNavStore.getState().requestChoice(option.value),
        })),
    })

    api.panels.registerEmptyTabSection({
      id: "creative",
      titleKey: creativeKey("emptyTab.title"),
      actions: [
        {
          id: "story",
          labelKey: creativeKey("emptyTab.newStory"),
          icon: BookOpen,
          run: (ctx) => {
            showWorkshopSection(ctx.activatePanel)
            useCreativeNavStore.getState().requestCreate("story")
          },
        },
        {
          id: "universe",
          labelKey: creativeKey("emptyTab.newUniverse"),
          icon: Globe2,
          run: (ctx) => {
            showWorkshopSection(ctx.activatePanel)
            useCreativeNavStore.getState().requestCreate("universe")
          },
        },
        {
          id: "workshop",
          labelKey: creativeKey("emptyTab.openWorkshop"),
          icon: Feather,
          run: (ctx) => openWorkshopDesk(ctx.activatePanel, ctx.openTab),
        },
      ],
    })

    api.treeDecorations.register({
      id: "creative-tree",
      subscribe: combineSubscriptions(
        (listener) =>
          useProjectStore.subscribe((state, prev) => {
            if (state.catalog !== prev.catalog) listener()
          }),
        (listener) =>
          useCreativeSettingsStore.subscribe((state, prev) => {
            if (state.showInTree !== prev.showInTree) listener()
          }),
        (listener) =>
          useCreativeNavStore.subscribe((state, prev) => {
            if (state.revealedWorkshop !== prev.revealedWorkshop) listener()
          }),
      ),
      decorateTree: (items, { vault }) => {
        const catalog = useProjectStore.getState().catalog
        const showInTree = useCreativeSettingsStore.getState().showInTree
        const temporarilyRevealed = useCreativeNavStore.getState().revealedWorkshop?.vault === vault
        return applyCreativeTree(items, catalog, vault, showInTree || temporarilyRevealed)
      },
      onSelectItem: (item, ctx) => {
        const catalog = useProjectStore.getState().catalog
        const collection = collectionForFolder(item, catalog, ctx.vault)
        if (!collection) return false
        showWorkshopSection(ctx.activatePanel)
        ctx.openTab(creativeTabTarget(catalog, creativeT, collection.workshopId))
        return true
      },
      getRevealTarget: (vault) => {
        const revealed = useCreativeNavStore.getState().revealedWorkshop
        return revealed && revealed.vault === vault ? { folderId: revealed.folderId } : null
      },
      clearRevealTarget: (vault) => {
        if (useCreativeNavStore.getState().revealedWorkshop?.vault === vault) {
          useCreativeNavStore.setState({ revealedWorkshop: null })
        }
      },
    })

    api.tabKinds.register({
      kind: "creative",
      isVirtual: true,
      subscribe: (listener) =>
        useProjectStore.subscribe((state, prev) => {
          if (state.catalog !== prev.catalog) listener()
        }),
      resolveHistoryTarget: (fileId) =>
        creativeHistoryTarget(fileId, useProjectStore.getState().catalog, creativeT),
      resolveLinkTarget: (target) =>
        creativeHistoryTarget(target, useProjectStore.getState().catalog, creativeT),
      getTabIcon: (tab) => {
        const parsed = parseCreativeFileId(tab.fileId)
        const resolved = resolveProjectTarget(
          useProjectStore.getState().catalog,
          parsed?.projectId ?? "",
        )
        if (resolved?.kind === "workshop" && resolved.workshop.icon) {
          return { icon: resolved.workshop.icon }
        }
        return { Icon: projectTargetIcon(resolved?.kind ?? "workshop") }
      },
      render: (host) => <CreativeTabSurface host={host} />,
    })

    api.editorExtensions.register({
      id: "creative-editor",
      subscribe: (listener) =>
        useProjectStore.subscribe((state, prev) => {
          if (state.catalog !== prev.catalog) listener()
        }),
      TiptapPluginBridge: EntityNamesBridge,
      NoteProvider: CreativeNoteProvider,
      EditorFrame: DossierFrame,
      NoteTrail: CreativeNoteTrailAdapter,
      getHiddenDatabasePropertyIds: (databaseId) => {
        const formatId = textStoryOf(useProjectStore.getState().catalog, databaseId)?.story.text
          ?.properties.format
        return formatId ? [formatId] : []
      },
    })

    api.workspaceEvents.onPathsMoved((vault, changes) => {
      refreshAfterWorkshopMove(vault, changes)
    })

    const stopCatalogSync = startProjectCatalogSync()
    api.tasks.register({
      id: "creative:catalog-sync",
      moduleId: "amby.creative",
      stop: stopCatalogSync,
    })
  },
  deactivate: () => {
    useProjectStore.getState().setDisabled()
    useCreativeNavStore.setState({
      revealedWorkshop: null,
      chooserOptions: [],
      createRequest: null,
      choiceRequest: null,
    })
  },
}
