import type { RenameOutcome } from "../file-actions/rename-outcome"
import { MissingTabTarget } from "../missing-tab-target"
import type { ActivityButton, PanelId, Side, PanelRenderProps } from "../panel-registry"
import type { LayoutLeafItem } from "../split-tree"
import type { ModuleContext } from "../modules"
import type { PanelScope } from "../app-config"
import type { RefreshSync } from "../sync/use-refresh-sync"
import type { SpotlightCreateAction } from "../sidebar-search"
import type { Tab } from "../use-tabs-store"
import * as React from "react"
import { useTranslation } from "react-i18next"
import { motion } from "motion/react"
import { ActivityBar } from "../activity-bar"
import { PanelHost } from "../panel-host"
import { GraphTabView, LazyEditorFallback, SurfaceSuspense } from "./lazy-surfaces"
import type { HelpContext } from "../help-modal"
import type { SettingsNavigationTarget } from "../settings-navigation"
import { FolderView } from "../folder-view"
import type { TreeItem } from "../sidebar-tree"
import {
  CreativePluginRequiredFallback,
  ModuleRequiredFallback,
} from "../editor/module-required-fallback"
import { useIsModuleFailed, useTabKind } from "@/lib/modules/host"
import { motionTransitions } from "@/lib/motion-config"
import { WorkspaceOverlays } from "./workspace-overlays"
import { useTabsStore } from "../use-tabs-store"
import { useVaultStore } from "../use-vault-store"

interface WorkspaceFocusLayoutProps {
  setFocusShowLeft: React.Dispatch<React.SetStateAction<boolean>>
  setFocusShowRight: React.Dispatch<React.SetStateAction<boolean>>
  graphEnabled: boolean
  handleSelect: (fileId: string, displayTitle?: string) => Promise<void>
  treeItems: TreeItem[]
  handleBack: (key?: unknown) => Promise<void> | undefined
  handleOpenInNewTab: (fileId: string) => Promise<void>
  showTagInPanel: (tag: string) => void
  refreshLinkGraph: () => void
  isFocusMode: true
  handleExitFocusMode: () => Promise<void>
  handleEnterFocusMode: () => Promise<void>
  handleForward: (key?: unknown) => Promise<void> | undefined
  canGoBack: boolean
  canGoForward: boolean
  setModuleEnabled: (
    id: string,
    enabled: boolean,
    ctx: ModuleContext,
    rememberInPreset?: boolean,
  ) => Promise<boolean>
  creativeEnabled: boolean
  renderContributedTab: (targetTab?: Tab | null, paneId?: string) => React.ReactNode
  activeFolder: TreeItem | null
  activeFolderMissing: boolean
  handleRenameFile: (id: string, newName: string) => Promise<RenameOutcome>
  handleNewFileIn: (
    parentId: string | null,
    inNewTab?: boolean,
    initialContent?: string,
  ) => Promise<void>
  handleNewFolderIn: (parentId: string | null, requestedName?: string) => Promise<void>
  handleConvertFolderToNote?: (folderId: string) => Promise<void>
  handleSetIcon: (id: string, icon: string) => void
  renderCachedTabSurfaces: (
    isFocusMode: boolean,
    leafItem?: LayoutLeafItem | null,
  ) => React.JSX.Element
  focusShowLeft: boolean
  leftButtons: ActivityButton[]
  activeBySide: Record<Side, PanelId | null>
  handleActivate: (defId: string) => void
  rightPanelEnabled: boolean
  moveButtonToSide: (defId: string, targetSide: Side) => void
  dnd: {
    draggingId: string | null
    onPointerDown: (defId: string) => (e: React.PointerEvent<HTMLElement>) => void
  }
  activityBarPresetProps: {
    refreshSync: RefreshSync
    presets: { id: string; label: string; hint: string }[]
    activePresetId: string
    onSwitchPreset: (id: string) => Promise<boolean>
    onImportPreset: () => Promise<void>
    onExportPreset: () => Promise<void>
    presetModified: boolean
    canSaveActivePreset: boolean
    onSaveActivePreset: () => void
    onSavePresetAs: () => void
    onResetActivePreset: () => undefined
    panelScope: PanelScope
    onSetPanelScope: (scope: PanelScope) => void
    onOpenSettings: (target?: SettingsNavigationTarget | null) => void
  }
  activityDockProps: (side: "left" | "right") => {
    pinned: boolean
    onPinnedChange: (pinned: boolean) => void
    onSetButtonHidden: (defId: string, hidden: boolean) => void
  }
  currentHelpContext: HelpContext
  panelRenderProps: PanelRenderProps
  focusShowRight: boolean
  rightButtons: ActivityButton[]
  displayTreeItems: TreeItem[]
  quickOpenCreateActions: SpotlightCreateAction[]
  loadVault: (path: string | null, activateBackend?: boolean) => Promise<void>
  handleOpenVault: () => Promise<void>
  handleRenameVault: (id: string, name: string) => void
  handleDeleteVault: (id: string) => Promise<void>
  handleMoveVault: (id: string) => Promise<void>
  deleteConfirmationDialog: React.ReactNode
  propertyMigrationDialog: React.JSX.Element
}

export function WorkspaceFocusLayout({
  setFocusShowLeft,
  setFocusShowRight,
  graphEnabled,
  handleSelect,
  treeItems,
  handleBack,
  handleOpenInNewTab,
  showTagInPanel,
  refreshLinkGraph,
  isFocusMode,
  handleExitFocusMode,
  handleEnterFocusMode,
  handleForward,
  canGoBack,
  canGoForward,
  setModuleEnabled,
  creativeEnabled,
  renderContributedTab,
  activeFolder,
  activeFolderMissing,
  handleRenameFile,
  handleNewFileIn,
  handleNewFolderIn,
  handleConvertFolderToNote,
  handleSetIcon,
  renderCachedTabSurfaces,
  focusShowLeft,
  leftButtons,
  activeBySide,
  handleActivate,
  rightPanelEnabled,
  moveButtonToSide,
  dnd,
  activityBarPresetProps,
  activityDockProps,
  currentHelpContext,
  panelRenderProps,
  focusShowRight,
  rightButtons,
  displayTreeItems,
  quickOpenCreateActions,
  loadVault,
  handleOpenVault,
  handleRenameVault,
  handleDeleteVault,
  handleMoveVault,
  deleteConfirmationDialog,
  propertyMigrationDialog,
}: WorkspaceFocusLayoutProps) {
  const { t } = useTranslation()
  // What the layout shows depends on the active tab and the open vault; it reads them itself.
  const activeTab = useTabsStore((s) => s.tabs.find((tab) => tab.key === s.activeTabKey) ?? null)
  const vault = useVaultStore((s) => s.vault) ?? ""
  const activeContributedTab = useTabKind(activeTab?.kind)
  const creativeFailed = useIsModuleFailed("amby.creative")
  // The full-window focus mode layer hosts the active workspace and its edge panels.
  return (
    <div
      data-help-area="content"
      data-glass-frame=""
      className="fixed inset-0 z-base flex flex-col overflow-hidden bg-surface"
      onMouseMove={(e) => {
        const w = window.innerWidth
        if (e.clientX < 20) setFocusShowLeft(true)
        if (e.clientX > w - 20) setFocusShowRight(true)
      }}
    >
      {activeTab?.kind === "graph" ? (
        graphEnabled ? (
          <SurfaceSuspense scope="graph">
            <div
              className="amby-workspace-surface relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-line/80 bg-editor-bg"
              style={{ boxShadow: "var(--shadow-editor-surface)" }}
            >
              <GraphTabView
                selectedId={null}
                onSelect={handleSelect}
                vault={vault}
                treeItems={treeItems}
                onBack={handleBack}
                onOpenInNewTab={handleOpenInNewTab}
                onTagClick={showTagInPanel}
                onRefresh={refreshLinkGraph}
                isFocusMode={isFocusMode}
                onToggleFocusMode={isFocusMode ? handleExitFocusMode : handleEnterFocusMode}
                onForward={handleForward}
                canGoBack={canGoBack}
                canGoForward={canGoForward}
              />
            </div>
          </SurfaceSuspense>
        ) : (
          <ModuleRequiredFallback
            moduleId="amby.graph"
            moduleName={t("settings.modules.graph")}
            onEnableModule={() => {
              void setModuleEnabled("graph", true, { vault })
            }}
          />
        )
      ) : activeContributedTab && activeTab ? (
        <SurfaceSuspense scope={activeTab.kind} resetKey={activeTab.fileId}>
          <div
            className="amby-workspace-surface relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-line/80 bg-editor-bg"
            style={{ boxShadow: "var(--shadow-editor-surface)" }}
          >
            {renderContributedTab()}
          </div>
        </SurfaceSuspense>
      ) : activeTab?.kind === "creative" ? (
        creativeEnabled && !creativeFailed ? (
          <LazyEditorFallback />
        ) : (
          <CreativePluginRequiredFallback
            vault={vault}
            onEnableModule={() => setModuleEnabled("creative", true, { vault })}
          />
        )
      ) : activeFolder?.type === "folder" ? (
        <FolderView
          isFocusMode={isFocusMode}
          folder={activeFolder}
          onOpenItem={handleSelect}
          onOpenInNewTab={handleOpenInNewTab}
          onNewNote={handleNewFileIn}
          onNewFolder={handleNewFolderIn}
          onConvertToNote={handleConvertFolderToNote}
          onRename={handleRenameFile}
          onIconChange={(icon) => handleSetIcon(activeFolder.id, icon)}
        />
      ) : activeFolderMissing && activeTab ? (
        <MissingTabTarget tabKey={activeTab.key} title={activeTab.title} />
      ) : (
        renderCachedTabSurfaces(true)
      )}

      {/* Left sidebar overlay. */}
      <motion.div
        className="amby-sidebar-overlay amby-sidebar-overlay--left fixed inset-y-0 left-0 z-sticky flex flex-col py-2"
        data-open={focusShowLeft ? "true" : "false"}
        initial={false}
        animate={{ x: focusShowLeft ? 0 : "-100%", opacity: focusShowLeft ? 1 : 0 }}
        transition={motionTransitions.panel}
        onMouseLeave={() => setFocusShowLeft(false)}
      >
        <div className="amby-sidebar-overlay-surface flex min-h-0 flex-1 overflow-hidden">
          <ActivityBar
            side="left"
            buttons={leftButtons}
            activeView={activeBySide.left}
            isPanelOpen={focusShowLeft}
            onActivate={handleActivate}
            onMoveToOtherSide={
              rightPanelEnabled ? (defId) => moveButtonToSide(defId, "right") : undefined
            }
            onPointerDownButton={dnd.onPointerDown}
            draggingId={dnd.draggingId}
            {...activityBarPresetProps}
            {...activityDockProps("left")}
            autoHideReveal={focusShowLeft}
            helpContext={currentHelpContext}
          />
          <div
            data-help-area="left-panel"
            style={{ width: "var(--amby-left-panel-width, 300px)" }}
            className="min-h-0 shrink-0"
          >
            <PanelHost side="left" activeId={activeBySide.left} props={panelRenderProps} flush />
          </div>
        </div>
      </motion.div>

      {/* Right sidebar overlay */}
      {rightPanelEnabled && (
        <motion.div
          className="amby-sidebar-overlay amby-sidebar-overlay--right fixed inset-y-0 right-0 z-sticky flex py-2"
          data-open={focusShowRight ? "true" : "false"}
          initial={false}
          animate={{ x: focusShowRight ? 0 : "100%", opacity: focusShowRight ? 1 : 0 }}
          transition={motionTransitions.panel}
          onMouseLeave={() => setFocusShowRight(false)}
        >
          <div className="amby-sidebar-overlay-surface flex min-h-0 flex-1 overflow-hidden">
            <div
              data-help-area="right-panel"
              style={{ width: "var(--amby-right-panel-width, 300px)" }}
              className="shrink-0"
            >
              <PanelHost
                side="right"
                activeId={activeBySide.right}
                props={panelRenderProps}
                flush
              />
            </div>
            <ActivityBar
              side="right"
              buttons={rightButtons}
              activeView={activeBySide.right}
              isPanelOpen={focusShowRight}
              onActivate={handleActivate}
              onMoveToOtherSide={(defId) => moveButtonToSide(defId, "left")}
              onPointerDownButton={dnd.onPointerDown}
              draggingId={dnd.draggingId}
              {...activityBarPresetProps}
              {...activityDockProps("right")}
              autoHideReveal={focusShowRight}
              helpContext={currentHelpContext}
            />
          </div>
        </motion.div>
      )}

      <WorkspaceOverlays
        displayTreeItems={displayTreeItems}
        quickOpenCreateActions={quickOpenCreateActions}
        handleSelect={handleSelect}
        handleOpenInNewTab={handleOpenInNewTab}
        handleNewFileIn={handleNewFileIn}
        loadVault={loadVault}
        handleOpenVault={handleOpenVault}
        handleRenameVault={handleRenameVault}
        handleDeleteVault={handleDeleteVault}
        handleMoveVault={handleMoveVault}
        currentHelpContext={currentHelpContext}
      />
      {deleteConfirmationDialog}
      {propertyMigrationDialog}
    </div>
  )
}
