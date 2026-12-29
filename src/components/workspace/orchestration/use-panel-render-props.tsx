import type { DeleteOrigin } from "../file-actions/delete-refusal"
import { Button } from "@/components/ui/button"
import type { RenameOutcome } from "../file-actions/rename-outcome"
import { isTauri } from "@/lib/storage"
import type { AttachmentItem, PanelRenderProps } from "../panel-registry"
import type { CustomProperty, NoteLayers, NoteProperties } from "@/lib/storage/types"
import { type DatabaseSummary, readFile, readNote } from "@/lib/storage"
import { showInFileManager } from "../show-in-file-manager"
import type { MoveOutcome } from "../file-actions/use-document-mutations"
import type { Tab, TabTarget } from "../use-tabs-store"
import { type VaultRecord, WorkspacePicker } from "../workspace-picker"
import type { DeleteMode } from "../file-actions/use-document-crud"
import type { Document } from "../use-doc-store"
import { ChevronsUpDown, FolderOpen } from "lucide-react"
import { DATABASE_LAYER_CREATION_AVAILABLE } from "../modules"
import * as React from "react"
import { useTranslation } from "react-i18next"
import type { SettingsNavigationTarget } from "../settings-navigation"
import type { TreeItem } from "../sidebar-tree"
import { useOverlaysStore } from "../use-overlays-store"
import { cn } from "@/lib/utils"
import { useSettingsStore } from "../use-settings-store"

interface UsePanelRenderPropsParams {
  displayTreeItems: TreeItem[]
  fileTreeItems: TreeItem[]
  selectedId: string
  vault: string | null
  handleTreeSelect: (id: string) => void
  handleOpenVault: () => Promise<void>
  handleRenameFile: (id: string, newName: string) => Promise<RenameOutcome>
  handleDeleteFile: (id: string, mode?: DeleteMode, from?: DeleteOrigin) => Promise<unknown>
  handleDeleteFiles: (ids: string[], mode?: DeleteMode) => Promise<unknown>
  handleNewFileIn: (
    parentId: string | null,
    inNewTab?: boolean,
    initialContent?: string,
  ) => Promise<void>
  handleNewFolderIn: (parentId: string | null, requestedName?: string) => Promise<void>
  handleNewCanvasIn: (parentId: string | null) => Promise<void>
  handleNewSketchIn: (parentId: string | null) => Promise<void>
  handleNewDatabase: (parentId: string | null, name: string) => Promise<void>
  handleAttachCanvasToNote: (canvasId: string) => Promise<void>
  handleAttachSketchToNote: (sketchId: string) => Promise<void>
  handleOpenInNewTab: (fileId: string) => Promise<void>
  handleOpenSplitRight: (fileId: string) => void
  handleOpenSplitDown: (fileId: string) => void
  handleOpenInNewWindow: (fileId: string) => void
  handleCloneFile: (fileId: string) => Promise<void>
  handleConvertFolderToNote: (folderId: string) => Promise<void>
  handleMoveItem: (sourceIds: string[], targetId: string | null) => Promise<MoveOutcome>
  handleSetIcon: (id: string, icon: string) => void
  pendingRenameId: string | null
  favorites: Set<string>
  handleToggleFavorite: (id: string) => void
  handleAttachLayerToFile: (
    fileId: string,
    layer: "canvas" | "database" | "sketch" | "note",
  ) => Promise<void>
  linkedLayersByDoc: Record<string, NoteLayers>
  supernotesEnabled: boolean
  databasesEnabled: boolean
  canvasEnabled: boolean
  sketchEnabled: boolean
  favoritesEnabled: boolean
  creativeEnabled: boolean
  openDatabaseTab: (databaseId: string, title: string, inNewTab?: boolean) => void
  openTab: (target: TabTarget, options?: { newTab?: boolean; inPlace?: boolean }) => void
  refreshAfterWorkspaceWrite: () => Promise<void>
  openSettings: (target?: SettingsNavigationTarget | null) => void
  currentProperties:
    | {
        kind: "folder"
        type: string
        id: string
        path: string
        noteCount: number
        folderCount: number
        backlinks?: undefined
        created?: undefined
        modified?: undefined
        frontmatter?: undefined
      }
    | {
        kind: "document"
        type: string
        backlinks: number
        created: string
        modified: string
        id: string
        frontmatter: NoteProperties
        path?: undefined
        noteCount?: undefined
        folderCount?: undefined
      }
    | null
  propertyError: string | null
  attachments: AttachmentItem[]
  attachmentImages: AttachmentItem[]
  selectedDatabase: DatabaseSummary | null
  activeTab: Tab | null
  currentFileIcon: string | undefined
  currentDoc: Document | null
  handleSelect: (fileId: string, displayTitle?: string) => Promise<void>
  handleUpsertCustomProperty: (property: CustomProperty) => Promise<CustomProperty>
  handleDeleteCustomProperty: (propertyId: string) => Promise<void>
  handleReorderCustomProperties: (propertyIds: string[]) => Promise<void>
  handleCreateProperty: (property: CustomProperty) => Promise<void>
  handleSetPropertyIcon: (name: string, icon: string) => Promise<void>
  handleSetPropertySettings: (name: string, settings: string) => Promise<void>
  handleRenameProperty: (name: string, newName: string) => Promise<void>
  handleChangePropertyType: (name: string, propertyType: string) => Promise<void>
  handleSetPropertyValue: (name: string, value: string) => Promise<void>
  handleSetPropertyList: (name: string, items: string[]) => Promise<void>
  handleHistoryRestored: (path?: string) => Promise<void>
  vaults: VaultRecord[]
  loadVault: (path: string | null, activateBackend?: boolean) => Promise<void>
  vaultName: string | undefined
}

export function usePanelRenderProps({
  displayTreeItems,
  fileTreeItems,
  selectedId,
  vault,
  handleTreeSelect,
  handleOpenVault,
  handleRenameFile,
  handleDeleteFile,
  handleDeleteFiles,
  handleNewFileIn,
  handleNewFolderIn,
  handleNewCanvasIn,
  handleNewSketchIn,
  handleNewDatabase,
  handleAttachCanvasToNote,
  handleAttachSketchToNote,
  handleOpenInNewTab,
  handleOpenSplitRight,
  handleOpenSplitDown,
  handleOpenInNewWindow,
  handleCloneFile,
  handleConvertFolderToNote,
  handleMoveItem,
  handleSetIcon,
  pendingRenameId,
  favorites,
  handleToggleFavorite,
  handleAttachLayerToFile,
  linkedLayersByDoc,
  supernotesEnabled,
  databasesEnabled,
  canvasEnabled,
  sketchEnabled,
  favoritesEnabled,
  creativeEnabled,
  openDatabaseTab,
  openTab,
  refreshAfterWorkspaceWrite,
  openSettings,
  currentProperties,
  propertyError,
  attachments,
  attachmentImages,
  selectedDatabase,
  activeTab,
  currentFileIcon,
  currentDoc,
  handleSelect,
  handleUpsertCustomProperty,
  handleDeleteCustomProperty,
  handleReorderCustomProperties,
  handleCreateProperty,
  handleSetPropertyIcon,
  handleSetPropertySettings,
  handleRenameProperty,
  handleChangePropertyType,
  handleSetPropertyValue,
  handleSetPropertyList,
  handleHistoryRestored,
  vaults,
  loadVault,
  vaultName,
}: UsePanelRenderPropsParams) {
  const { t } = useTranslation()
  const deleteMode = useSettingsStore((state) => state.prefs.files.deleteMode)
  const workspacePinned = useSettingsStore((state) => state.prefs.pinWorkspace)
  const panelRenderProps: PanelRenderProps = React.useMemo(
    () => ({
      treeItems: displayTreeItems,
      fileTreeItems,
      selectedId,
      vault,
      onSelect: handleTreeSelect,
      onOpenVault: handleOpenVault,
      onRename: handleRenameFile,
      onDelete: handleDeleteFile,
      onDeleteMany: handleDeleteFiles,
      onNewFile: handleNewFileIn,
      onCreateNoteFromText: (content) => handleNewFileIn(null, true, content),
      onNewFolder: handleNewFolderIn,
      onNewCanvas: handleNewCanvasIn,
      onNewSketch: handleNewSketchIn,
      onNewDatabase: handleNewDatabase,
      onAttachCanvas: supernotesEnabled ? handleAttachCanvasToNote : undefined,
      onAttachSketch: supernotesEnabled ? handleAttachSketchToNote : undefined,
      onOpenInNewTab: handleOpenInNewTab,
      onOpenSplitRight: handleOpenSplitRight,
      onOpenSplitDown: handleOpenSplitDown,
      onOpenInNewWindow: handleOpenInNewWindow,
      onCloneFile: handleCloneFile,
      onConvertFolderToNote: supernotesEnabled ? handleConvertFolderToNote : undefined,
      onOpenInExplorer: (path: string) => void showInFileManager(path),
      onMoveItem: handleMoveItem,
      onSetIcon: handleSetIcon,
      deleteMode,
      triggerRenameId: pendingRenameId,
      readFile: async (id: string) => (vault ? (await readNote(vault, id)).content : readFile(id)),
      favorites,
      onToggleFavorite: handleToggleFavorite,
      onAttachLayer: supernotesEnabled ? handleAttachLayerToFile : undefined,
      linkedLayersByDoc,
      supernotesEnabled,
      canCreateDatabaseLayer: DATABASE_LAYER_CREATION_AVAILABLE && databasesEnabled,
      databaseRuntimeEnabled: databasesEnabled,
      canvasEnabled,
      sketchEnabled,
      favoritesEnabled,
      creativeEnabled,
      onOpenDatabase: openDatabaseTab,
      onOpenTab: openTab,
      onRefreshWorkspace: refreshAfterWorkspaceWrite,
      onOpenSettings: openSettings,
      properties: currentProperties,
      propertyError,
      attachments,
      attachmentImages,
      databaseProperties: selectedDatabase
        ? {
            kind: "database" as const,
            id: selectedDatabase.databaseId,
            title:
              activeTab?.kind === "database" && activeTab.fileId === selectedDatabase.databaseId
                ? activeTab.title
                : selectedDatabase.title,
            icon: currentFileIcon ?? selectedDatabase.icon ?? null,
            propertyCount: selectedDatabase.properties.length,
            manifestRevision: selectedDatabase.manifestRevision,
            properties: selectedDatabase.properties,
            viewCount: selectedDatabase.views.length,
            locked: selectedDatabase.locked,
          }
        : null,
      currentDocId: currentDoc?.id ?? null,
      currentDocPath: currentDoc?.path ?? null,
      onSelectLink: handleSelect,
      onUpsertCustomProperty: handleUpsertCustomProperty,
      onDeleteCustomProperty: handleDeleteCustomProperty,
      onReorderCustomProperties: handleReorderCustomProperties,
      // Where the properties are changed by name (docs/sync-plan.md, З60) the rows use these.
      ...(isTauri()
        ? {
            onCreateProperty: handleCreateProperty,
            onSetPropertyIcon: handleSetPropertyIcon,
            onSetPropertySettings: handleSetPropertySettings,
            onRenameProperty: handleRenameProperty,
            onChangePropertyType: handleChangePropertyType,
            onSetPropertyValue: handleSetPropertyValue,
            onSetPropertyList: handleSetPropertyList,
          }
        : {}),
      onHistoryRestored: handleHistoryRestored,
      workspaceSwitcher: (
        <WorkspacePicker
          vaults={vaults}
          currentPath={vault}
          onSelect={loadVault}
          onAdd={handleOpenVault}
          onManage={() => useOverlaysStore.getState().setVaultManagerOpen(true)}
        >
          <Button
            variant="outline"
            size={null}
            type="button"
            aria-label={`${t("vaultPicker.workspaceLabel")}: ${vaultName ?? t("workspace.name")}`}
            className={cn(
              "h-auto w-full min-w-0 shrink justify-start text-left whitespace-normal shadow-none",
              workspacePinned
                ? "rounded-none border-0 bg-transparent px-6 pt-3 pb-4.5 dark:bg-transparent dark:hover:bg-surface-hover"
                : "rounded-lg border-line bg-surface/70 px-3 py-2.5 dark:border-line dark:bg-surface/70 dark:hover:bg-surface-hover",
            )}
          >
            <FolderOpen className="size-4 shrink-0 text-fg-muted" />
            <span className="min-w-0 flex-1 truncate text-sm font-medium text-fg">
              {vaultName ?? t("workspace.name")}
            </span>
            <ChevronsUpDown className="size-4 shrink-0 text-fg-muted" />
          </Button>
        </WorkspacePicker>
      ),
    }),
    [
      deleteMode,
      workspacePinned,
      displayTreeItems,
      fileTreeItems,
      selectedId,
      vault,
      handleSelect,
      handleTreeSelect,
      handleOpenVault,
      handleRenameFile,
      handleDeleteFile,
      handleDeleteFiles,
      handleNewFileIn,
      handleNewFolderIn,
      handleNewCanvasIn,
      handleNewSketchIn,
      handleNewDatabase,
      handleAttachCanvasToNote,
      handleAttachSketchToNote,
      handleOpenInNewTab,
      handleOpenSplitRight,
      handleOpenSplitDown,
      handleOpenInNewWindow,
      handleCloneFile,
      handleConvertFolderToNote,
      handleMoveItem,
      handleSetIcon,
      pendingRenameId,
      favorites,
      handleToggleFavorite,
      handleAttachLayerToFile,
      linkedLayersByDoc,
      supernotesEnabled,
      currentProperties,
      propertyError,
      attachments,
      attachmentImages,
      selectedDatabase,
      currentFileIcon,
      activeTab?.kind,
      activeTab?.fileId,
      activeTab?.title,
      databasesEnabled,
      canvasEnabled,
      sketchEnabled,
      favoritesEnabled,
      creativeEnabled,
      openDatabaseTab,
      openTab,
      refreshAfterWorkspaceWrite,
      openSettings,
      handleUpsertCustomProperty,
      handleDeleteCustomProperty,
      handleReorderCustomProperties,
      handleCreateProperty,
      handleSetPropertyIcon,
      handleSetPropertySettings,
      handleRenameProperty,
      handleChangePropertyType,
      handleSetPropertyValue,
      handleSetPropertyList,
      currentDoc?.id,
      currentDoc?.path,
      handleHistoryRestored,
      vaults,
      vaultName,
      loadVault,
      t,
    ],
  )
  return { panelRenderProps }
}
