import { installNativeInsets } from "./native-insets"
import * as React from "react"
import { useTranslation } from "react-i18next"
import { AnimatePresence, animate, useReducedMotion } from "motion/react"
import { mobileFadeSlideUp, mobileTransitions } from "@/lib/motion-config"
import {
  CalendarDays,
  ChevronRight,
  CloudCheck,
  CloudOff,
  CloudUpload,
  FilePlus,
  FileText,
  FolderPlus,
  HelpCircle,
  Lock,
  LockOpen,
  PanelLeft,
  PanelRight,
  RefreshCw,
  Settings,
  X,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import type { HeaderTab } from "../header-tabs"
import { buildBreadcrumb, stripMdExt } from "../editor/document-breadcrumbs-utils"
import type { RenameOutcome } from "../file-actions/rename-outcome"
import type { ModuleContext } from "../modules"
import type { SettingsNavigationTarget } from "../settings-navigation"
import type { TreeItem } from "../sidebar-tree"
import type { SpotlightCreateAction } from "../sidebar-search"
import type { LayoutLeafItem } from "../split-tree"
import type { RefreshSync } from "../sync/use-refresh-sync"
import { useNoticesDockSummary } from "../sync/use-notices-dock-summary"
import type { HelpContext } from "../help-modal"
import type { Tab } from "../use-tabs-store"
import { useTabsStore } from "../use-tabs-store"
import { EditorSurfaceProfileContext } from "../editor/editor-surface-profile"
import { SinglePaneContent } from "../orchestration/single-pane-content"
import { WorkspaceOverlays } from "../orchestration/workspace-overlays"
import { useOverlaysStore } from "../use-overlays-store"
import { usePanelSwipe } from "./panel-swipe"
import { SidePanel } from "./side-panel"
import { sectionsFor, type MobilePanels } from "./mobile-panels"
import { BottomIslandsOrKeyboard } from "./bottom-chrome"
import { useKeyboardViewport } from "./keyboard-viewport"
import { selectKeyboardCompact, selectKeyboardOpen, useMobileKeyboardStore } from "./keyboard-store"
import { HeaderIslands, type MobileCrumb } from "./header-islands"
import { useMobileChromeStore } from "./mobile-chrome-store"
import { MobileSheet } from "./mobile-sheet"
import { MobileSearchScreen } from "./mobile-search-screen"
import { MobileHelpSheetContent } from "./mobile-help-sheet"
import { MobileVaultsSheetContent } from "./mobile-vault-picker"
import { MobileSettingsScreen } from "./mobile-settings-screen"
import { MobileTabsOverview } from "./mobile-tabs-overview"
import { MobileNewTabScreen } from "./mobile-new-tab-screen"
import { useNoteModulesStore } from "../note-modules/note-modules-store"
import { searchNotes } from "@/lib/storage"
import { useVaultStore } from "../use-vault-store"
import { TabStrip } from "./tab-strip"
import { useIslandVisibility } from "./use-island-visibility"
import { useAndroidBack } from "./use-android-back"
import { useMobileShellStore } from "./use-mobile-shell-store"

export interface WorkspaceMobileLayoutProps {
  panels: MobilePanels
  vaultName: string | undefined
  headerTabs: HeaderTab[]
  handleTabChange: (key: string) => void
  handleTabClose: (key: string) => void
  handleCloseOtherTabs: (key: string) => void
  handleCloseAllTabs: () => void
  refreshSync: RefreshSync
  openSettings: (target?: SettingsNavigationTarget | null) => void
  registerScrollListener: (listener: ((scrollTop: number) => void) | null) => void
  graphEnabled: boolean
  handleSelect: (fileId: string, displayTitle?: string) => Promise<void>
  treeItems: TreeItem[]
  treeItemById: Map<string, TreeItem>
  handleBack: (key?: unknown) => Promise<void> | undefined
  handleForward: (key?: unknown) => Promise<void> | undefined
  canGoBack: boolean
  canGoForward: boolean
  handleOpenInNewTab: (fileId: string) => Promise<void>
  showTagInPanel: (tag: string) => void
  refreshLinkGraph: () => void
  handleExitFocusMode: () => Promise<void>
  handleEnterFocusMode: () => Promise<void>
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
  displayTreeItems: TreeItem[]
  quickOpenCreateActions: SpotlightCreateAction[]
  loadVault: (path: string | null, activateBackend?: boolean) => Promise<void>
  handleOpenVault: () => Promise<void>
  handleRenameVault: (id: string, name: string) => void
  handleDeleteVault: (id: string) => Promise<void>
  handleMoveVault: (id: string) => Promise<void>
  currentHelpContext: HelpContext
  deleteConfirmationDialog: React.ReactNode
  propertyMigrationDialog: React.JSX.Element
}

/**
 * Lazy-loaded mobile workspace shell: floating header islands, thin tab strip (2+ tabs),
 * single-pane content area, adaptive bottom islands, and bottom sheets.
 */
export function WorkspaceMobileLayout({
  panels,
  vaultName,
  headerTabs,
  handleTabChange,
  handleTabClose,
  handleCloseOtherTabs,
  handleCloseAllTabs,
  refreshSync,
  registerScrollListener,
  graphEnabled,
  handleSelect,
  treeItems,
  treeItemById,
  handleBack,
  handleForward,
  canGoBack,
  canGoForward,
  handleOpenInNewTab,
  showTagInPanel,
  refreshLinkGraph,
  handleExitFocusMode,
  handleEnterFocusMode,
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
  displayTreeItems,
  quickOpenCreateActions,
  loadVault,
  handleOpenVault,
  handleRenameVault,
  handleDeleteVault,
  handleMoveVault,
  currentHelpContext,
  deleteConfirmationDialog,
  propertyMigrationDialog,
}: WorkspaceMobileLayoutProps) {
  const { t } = useTranslation()
  const activeTab = useTabsStore((s) => s.tabs.find((tab) => tab.key === s.activeTabKey) ?? null)
  const activeTabKey = useTabsStore((s) => s.activeTabKey)
  const activeSheet = useMobileShellStore((s) => s.activeSheet)
  const settingsSection = useMobileShellStore((s) => s.settingsSection)
  const tabsOverviewOpen = useMobileShellStore((s) => s.tabsOverviewOpen)
  const newTabOpen = useMobileShellStore((s) => s.newTabOpen)
  const openSheet = useMobileShellStore((s) => s.openSheet)
  const closeSheet = useMobileShellStore((s) => s.closeSheet)
  const openTabsOverview = useMobileShellStore((s) => s.openTabsOverview)
  const closeTabsOverview = useMobileShellStore((s) => s.closeTabsOverview)
  const openNewTab = useMobileShellStore((s) => s.openNewTab)
  const closeNewTab = useMobileShellStore((s) => s.closeNewTab)
  const openMobileSettings = useMobileShellStore((s) => s.openSettings)
  const closeMobileSettings = useMobileShellStore((s) => s.closeSettings)
  const setPathExpanded = useMobileShellStore((s) => s.setPathExpanded)

  const chromeTitle = useMobileChromeStore((s) => s.title)
  const chromeCrumbs = useMobileChromeStore((s) => s.crumbs)
  const noticesSummary = useNoticesDockSummary()
  useKeyboardViewport()
  const keyboardOpen = useMobileKeyboardStore(selectKeyboardOpen)
  const keyboardCompact = useMobileKeyboardStore(selectKeyboardCompact)
  const searchOpen = useOverlaysStore((s) => s.searchOpen)
  const vault = useVaultStore((s) => s.vault)
  const templatesEnabled = useNoteModulesStore((s) => s.templatesEnabled)
  const showTemplateDialog = useNoteModulesStore((s) => s.show)
  const openDaily = useNoteModulesStore((s) => s.openDaily)

  const {
    hidden,
    onScrollPosition,
    onUserInput,
    reset: resetIslandVisibility,
    resume: resumeIslandVisibility,
  } = useIslandVisibility({
    disabled: activeSheet !== null,
    onHide: () => setPathExpanded(false),
  })

  // The caret auto-scroll may have hidden the islands while typing. Bring them back when the
  // keyboard goes away; `resume` keeps the scroll offset and ignores the resize scrolls that
  // follow, until the next gesture.
  const wasKeyboardOpen = React.useRef(keyboardOpen)
  React.useLayoutEffect(() => {
    if (wasKeyboardOpen.current && !keyboardOpen) resumeIslandVisibility()
    wasKeyboardOpen.current = keyboardOpen
  }, [keyboardOpen, resumeIslandVisibility])

  React.useEffect(() => {
    registerScrollListener(onScrollPosition)
    return () => registerScrollListener(null)
  }, [registerScrollListener, onScrollPosition])

  React.useLayoutEffect(() => installNativeInsets(), [])

  React.useLayoutEffect(() => {
    resetIslandVisibility()
    setPathExpanded(false)
  }, [activeTabKey, activeTab?.fileId, resetIslandVisibility, setPathExpanded])

  React.useEffect(() => {
    return () => {
      useMobileShellStore.getState().reset()
      useMobileChromeStore.getState().reset()
    }
  }, [])

  const fallbackCrumbs = React.useMemo<readonly MobileCrumb[]>(() => {
    if (!activeTab) return []
    if (activeTab.kind !== "document" && activeTab.kind !== "folder") return []
    const segments = buildBreadcrumb(displayTreeItems, activeTab.fileId)
    return segments.map((seg) => ({
      label: seg.name,
      path: seg.id,
      kind: seg.kind === "folder" ? "folder" : "note",
    }))
  }, [activeTab, displayTreeItems])

  // A screen or note switch plays the prototype's `fadeSlideUp` on the content (not on first paint).
  const reducedMotion = useReducedMotion()
  const contentRef = React.useRef<HTMLDivElement | null>(null)
  const switchKey = `${activeTabKey}|${activeTab?.fileId ?? ""}`
  const lastSwitchKey = React.useRef(switchKey)
  React.useEffect(() => {
    if (lastSwitchKey.current === switchKey) return
    lastSwitchKey.current = switchKey
    const el = contentRef.current
    if (!el || reducedMotion) return
    const controls = animate(
      el,
      {
        opacity: [mobileFadeSlideUp.initial.opacity, 1],
        y: [mobileFadeSlideUp.initial.y, 0],
      },
      mobileTransitions.std,
    )
    // Leave no transform behind: a transformed wrapper would contain fixed descendants.
    void controls.then(() => {
      el.style.removeProperty("transform")
      el.style.removeProperty("opacity")
    })
    return () => controls.stop()
  }, [switchKey, reducedMotion])

  const crumbs = chromeCrumbs.length > 0 ? chromeCrumbs : fallbackCrumbs

  const title = React.useMemo(() => {
    if (chromeTitle) return chromeTitle
    if (activeFolder) return activeFolder.name
    if (activeTab?.kind === "graph") return t("workspace.graphTab")
    if (activeTab) return stripMdExt(activeTab.title) || t("defaults.untitled")
    return vaultName ?? t("app.name")
  }, [chromeTitle, activeFolder, activeTab, vaultName, t])

  const isNoteScreen = activeTab?.kind === "document" && !activeFolder && !activeFolderMissing
  const hasTabStrip = headerTabs.length >= 2

  const handleOpenCrumb = React.useCallback(
    (crumb: MobileCrumb) => {
      const target = treeItemById.get(crumb.path)
      const targetId = target?.id ?? crumb.path
      if (activeTab?.fileId === targetId) return
      void handleSelect(targetId, crumb.label)
    },
    [activeTab?.fileId, handleSelect, treeItemById],
  )

  const handleContentScrollCapture = React.useCallback(
    (event: React.UIEvent<HTMLDivElement>) => {
      const target = event.target
      if (!(target instanceof HTMLElement)) return
      if (target.closest("[data-hscroll]")) return
      if (target.scrollHeight <= target.clientHeight + 4) return
      onScrollPosition(target.scrollTop)
    },
    [onScrollPosition],
  )

  const swipe = usePanelSwipe(
    (next) => sectionsFor(panels, next).length > 0,
    () => {
      closeSheet()
      setPathExpanded(false)
    },
  )
  const { side, open: openSide } = swipe
  useAndroidBack({
    panelOpen: side !== null,
    closePanel: swipe.close,
    canGoBack,
    goBack: () => void handleBack(),
  })
  const syncConfigured = refreshSync.state !== "local" && refreshSync.state !== "checking"
  const sheetTitle =
    activeSheet === "create"
      ? t("common.create")
      : activeSheet === "menu"
        ? t("mobile.navigation.menu")
        : activeSheet === "tabs"
          ? t("tabs.tabList")
          : activeSheet === "notices"
            ? syncConfigured
              ? t("mobile.notices.titleWithSync")
              : t("actions.notifications")
            : activeSheet === "help"
              ? t("actions.help")
              : activeSheet === "vaults"
                ? t("mobile.vaults.title")
                : ""

  const NoticesSyncIcon =
    refreshSync.state === "problem"
      ? CloudOff
      : refreshSync.state === "synced"
        ? CloudCheck
        : CloudUpload

  const syncStatusTitle =
    refreshSync.state === "synced"
      ? t("mobile.sync.synced")
      : refreshSync.state === "problem"
        ? t("mobile.sync.problem")
        : t("mobile.sync.syncing")

  const syncStatusSub =
    refreshSync.state === "problem"
      ? t("mobile.sync.problemSub")
      : refreshSync.state === "synced"
        ? t("mobile.sync.syncedSub")
        : t("mobile.sync.syncingSub")

  const noticesFooter =
    activeSheet === "notices" && syncConfigured ? (
      <div className="amby-mobile-sync-footer">
        <button
          type="button"
          className="amby-mobile-sync-footer-bar"
          data-mobile-action="open-sync-settings"
          onClick={() => {
            closeSheet()
            openMobileSettings("sync")
          }}
        >
          <span className="amby-mobile-sync-footer-icon" data-sync-state={refreshSync.state}>
            <NoticesSyncIcon className="size-4" />
          </span>
          <span className="amby-mobile-row-main">
            <span className="amby-mobile-row-title">{syncStatusTitle}</span>
            <span className="amby-mobile-row-meta">{syncStatusSub}</span>
          </span>
          <ChevronRight className="size-4 shrink-0 text-fg-muted" aria-hidden="true" />
        </button>
      </div>
    ) : undefined

  return (
    <div data-mobile-shell="" data-help-area="content" className="amby-mobile-shell">
      {keyboardCompact ? null : (
        <HeaderIslands
          title={title}
          crumbs={crumbs}
          canGoBack={canGoBack}
          canGoForward={canGoForward}
          onBack={() => void handleBack()}
          onForward={() => void handleForward()}
          onOpenCrumb={handleOpenCrumb}
          syncState={refreshSync.state}
          noticesCount={noticesSummary?.count ?? 0}
          noticesLevel={noticesSummary?.level ?? null}
          onOpenNotices={() => openSheet("notices")}
          hidden={hidden}
        >
          <TabStrip
            tabs={headerTabs}
            activeTabKey={activeTabKey}
            onTabChange={handleTabChange}
            onTabClose={handleTabClose}
            onCloseOtherTabs={handleCloseOtherTabs}
          />
        </HeaderIslands>
      )}

      <main
        {...(!activeSheet && (!activeTab || isNoteScreen || activeFolder) ? swipe.handlers : {})}
        className="amby-mobile-content"
        data-has-tab-strip={hasTabStrip ? "true" : "false"}
        data-keyboard={keyboardCompact ? "compact" : keyboardOpen ? "open" : undefined}
        onPointerDownCapture={onUserInput}
        onWheelCapture={onUserInput}
        onKeyDownCapture={onUserInput}
        onScrollCapture={handleContentScrollCapture}
      >
        <EditorSurfaceProfileContext.Provider value="touch">
          <div ref={contentRef} className="flex min-h-0 min-w-0 flex-1 flex-col">
            <SinglePaneContent
              isFocusMode={false}
              mobile
              graphEnabled={graphEnabled}
              handleSelect={handleSelect}
              treeItems={treeItems}
              handleBack={handleBack}
              handleOpenInNewTab={handleOpenInNewTab}
              showTagInPanel={showTagInPanel}
              refreshLinkGraph={refreshLinkGraph}
              handleExitFocusMode={handleExitFocusMode}
              handleEnterFocusMode={handleEnterFocusMode}
              handleForward={handleForward}
              canGoBack={canGoBack}
              canGoForward={canGoForward}
              setModuleEnabled={setModuleEnabled}
              creativeEnabled={creativeEnabled}
              renderContributedTab={renderContributedTab}
              activeFolder={activeFolder}
              activeFolderMissing={activeFolderMissing}
              handleRenameFile={handleRenameFile}
              handleNewFileIn={handleNewFileIn}
              handleNewFolderIn={handleNewFolderIn}
              handleConvertFolderToNote={handleConvertFolderToNote}
              handleSetIcon={handleSetIcon}
              renderCachedTabSurfaces={renderCachedTabSurfaces}
            />
          </div>
        </EditorSurfaceProfileContext.Provider>
      </main>

      <div className="amby-mobile-system-strip" data-edge="top" aria-hidden="true" />
      <div className="amby-mobile-system-strip" data-edge="bottom" aria-hidden="true" />

      <AnimatePresence>
        {searchOpen && (
          <MobileSearchScreen
            key="mobile-search"
            items={displayTreeItems}
            vault={vault}
            searchNotes={searchNotes}
            onSelect={(id) => {
              useOverlaysStore.getState().setSearchOpen(false)
              void handleSelect(id)
            }}
            onClose={() => useOverlaysStore.getState().setSearchOpen(false)}
          />
        )}
      </AnimatePresence>
      <AnimatePresence>
        {tabsOverviewOpen && (
          <MobileTabsOverview
            key="mobile-tabs-overview"
            tabs={headerTabs}
            activeTabKey={activeTabKey}
            onSelectTab={handleTabChange}
            onCloseTab={handleTabClose}
            onCloseAllTabs={handleCloseAllTabs}
            onNewTab={openNewTab}
            onDone={closeTabsOverview}
          />
        )}
      </AnimatePresence>
      <AnimatePresence>
        {newTabOpen && (
          <MobileNewTabScreen
            key="mobile-new-tab"
            onClose={closeNewTab}
            onNewNote={() => void handleNewFileIn(activeFolder?.id ?? null, true)}
            onFromTemplate={
              templatesEnabled ? () => showTemplateDialog(activeFolder?.path ?? null) : undefined
            }
            onDailyNote={openDaily ?? undefined}
            onNewFolder={() => void handleNewFolderIn(activeFolder?.id ?? null)}
            onSearch={() => useOverlaysStore.getState().setSearchOpen(true)}
          />
        )}
      </AnimatePresence>
      <AnimatePresence>
        {settingsSection !== null && (
          <MobileSettingsScreen
            key="mobile-settings"
            section={settingsSection}
            syncState={refreshSync.state}
            vaultName={vaultName}
            onClose={closeMobileSettings}
          />
        )}
      </AnimatePresence>
      <MobileNoteNotices />
      <BottomIslandsOrKeyboard
        isNoteScreen={isNoteScreen}
        tabCount={headerTabs.length}
        hidden={hidden}
        activeSheet={activeSheet}
        onOpenSearch={() => {
          setPathExpanded(false)
          useOverlaysStore.getState().setSearchOpen(true)
        }}
        onOpenCreate={() => openSheet("create")}
        onOpenMenu={() => openSheet("menu")}
        onOpenTabs={openTabsOverview}
      />

      <MobileSheet
        open={activeSheet !== null}
        title={sheetTitle}
        footer={noticesFooter}
        onClose={closeSheet}
      >
        {activeSheet === "create" ? (
          <div className="amby-mobile-sheet-list">
            <Button
              type="button"
              variant="row"
              className="amby-mobile-sheet-row"
              onClick={() => {
                closeSheet()
                void handleNewFileIn(activeFolder?.id ?? null, true)
              }}
            >
              <FilePlus className="size-4" />
              <span>{t("mobile.sheets.newNote")}</span>
            </Button>
            {templatesEnabled && (
              <Button
                type="button"
                variant="row"
                className="amby-mobile-sheet-row"
                onClick={() => {
                  closeSheet()
                  showTemplateDialog(activeFolder?.path ?? null)
                }}
              >
                <FileText className="size-4" />
                <span>{t("mobile.sheets.fromTemplate")}</span>
              </Button>
            )}
            <Button
              type="button"
              variant="row"
              className="amby-mobile-sheet-row"
              onClick={() => {
                closeSheet()
                void handleNewFolderIn(activeFolder?.id ?? null)
              }}
            >
              <FolderPlus className="size-4" />
              <span>{t("mobile.sheets.newFolder")}</span>
            </Button>
            {openDaily && (
              <Button
                type="button"
                variant="row"
                className="amby-mobile-sheet-row"
                onClick={() => {
                  closeSheet()
                  openDaily()
                }}
              >
                <CalendarDays className="size-4" />
                <span>{t("mobile.sheets.dailyNote")}</span>
              </Button>
            )}
          </div>
        ) : null}

        {activeSheet === "menu" ? (
          <div className="amby-mobile-sheet-list amby-mobile-menu-sheet">
            <div className="amby-mobile-menu-panels-grid">
              {(["left", "right"] as const).map(
                (target) =>
                  sectionsFor(panels, target).length > 0 && (
                    <button
                      key={target}
                      type="button"
                      className="amby-mobile-menu-panel-tile"
                      data-open-side={target}
                      onClick={() => openSide(target)}
                    >
                      {target === "left" ? (
                        <PanelLeft className="size-4" />
                      ) : (
                        <PanelRight className="size-4" />
                      )}
                      <span>
                        {t(target === "left" ? "mobile.menu.leftPanel" : "mobile.menu.rightPanel")}
                      </span>
                    </button>
                  ),
              )}
            </div>
            {isNoteScreen && <MobileNoteMenu close={closeSheet} />}
            <div className="amby-mobile-menu-app-tiles" role="toolbar" aria-label={t("app.name")}>
              <button
                type="button"
                className="amby-mobile-menu-app-tile"
                data-mobile-action="open-help"
                onClick={() => openSheet("help")}
              >
                <HelpCircle className="size-5" />
                <span>{t("actions.help")}</span>
              </button>
              <button
                type="button"
                className="amby-mobile-menu-app-tile"
                data-mobile-action="refresh-vault"
                disabled={refreshSync.busy}
                onClick={() => {
                  closeSheet()
                  void refreshSync.refresh()
                }}
              >
                <RefreshCw className="size-5" />
                <span>{t("actions.refresh")}</span>
              </button>
              <button
                type="button"
                className="amby-mobile-menu-app-tile"
                data-mobile-action="open-settings"
                onClick={() => {
                  closeSheet()
                  openMobileSettings("root")
                }}
              >
                <Settings className="size-5" />
                <span>{t("common.settings")}</span>
              </button>
            </div>
          </div>
        ) : null}

        {activeSheet === "tabs" ? (
          <div className="amby-mobile-sheet-list">
            {headerTabs.map((tab) => {
              const isActive = tab.key === activeTabKey
              const label = tab.title || t("defaults.untitled")
              return (
                <div key={tab.key} className="amby-mobile-sheet-tab-row">
                  <Button
                    type="button"
                    variant="row"
                    className={
                      isActive ? "amby-mobile-sheet-row is-active" : "amby-mobile-sheet-row"
                    }
                    onClick={() => {
                      handleTabChange(tab.key)
                      closeSheet()
                    }}
                  >
                    <span className="truncate">{label}</span>
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="amby-mobile-touch-btn amby-mobile-round-btn"
                    aria-label={t("tabs.closeTab")}
                    onClick={() => {
                      handleTabClose(tab.key)
                      if (headerTabs.length <= 2) closeSheet()
                    }}
                  >
                    <X className="size-4" />
                  </Button>
                </div>
              )
            })}
            {headerTabs.length > 0 ? (
              <Button
                type="button"
                variant="danger"
                className="amby-mobile-sheet-row"
                onClick={() => {
                  handleCloseAllTabs()
                  closeSheet()
                }}
              >
                <span>{t("tabs.closeAll")}</span>
              </Button>
            ) : null}
          </div>
        ) : null}

        {activeSheet === "notices" ? (
          <div className="amby-mobile-sheet-list">
            <p className="amby-mobile-sheet-hint">
              {noticesSummary && noticesSummary.count > 0
                ? t("mobile.sheets.noticesCount", { count: noticesSummary.count })
                : t("mobile.sheets.noticesEmpty")}
            </p>
          </div>
        ) : null}

        {activeSheet === "help" ? <MobileHelpSheetContent onClose={closeSheet} /> : null}

        {activeSheet === "vaults" ? (
          <MobileVaultsSheetContent
            loadVault={loadVault}
            onOpenVault={handleOpenVault}
            onClose={closeSheet}
          />
        ) : null}
      </MobileSheet>

      {side && (
        <SidePanel
          loadVault={loadVault}
          panels={panels}
          side={side}
          swipe={swipe}
          graphEnabled={graphEnabled}
        />
      )}
      <WorkspaceOverlays
        mobile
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

// Keep the subscription local so a new notice element cannot re-render its own publisher.
function MobileNoteNotices() {
  const notices = useMobileChromeStore((state) => state.notices)
  return notices ? <div className="amby-mobile-note-notices">{notices}</div> : null
}

const phoneActions = new Set(["favorite", "open-in-new-tab", "rename", "archive"])
function MobileNoteMenu({ close }: { close: () => void }) {
  const { t } = useTranslation()
  const groups = useMobileChromeStore((state) => state.menuGroups)
  const items = groups.flat()
  const readItem = items.find((item) => item.id === "view-read")
  const liveItem = items.find((item) => item.id === "view-live")
  const isReading = Boolean(readItem?.checked)
  const canToggleRead = Boolean(isReading ? liveItem?.onSelect : readItem?.onSelect)
  const rest = items.filter((item) => phoneActions.has(item.id) && item.onSelect)

  return (
    <div className="amby-mobile-card">
      {canToggleRead ? (
        <button
          type="button"
          role="switch"
          aria-checked={isReading}
          data-note-action={isReading ? "view-live" : "view-read"}
          className="amby-mobile-switch-row"
          onClick={() => {
            close()
            if (isReading) liveItem?.onSelect?.()
            else readItem?.onSelect?.()
          }}
        >
          <span className="amby-mobile-switch-label">
            {isReading ? <Lock className="size-4" /> : <LockOpen className="size-4" />}
            <span>{t("mobile.menu.readingMode")}</span>
          </span>
          <span className="amby-mobile-switch-track" data-checked={isReading ? "true" : "false"}>
            <span className="amby-mobile-switch-thumb" />
          </span>
        </button>
      ) : null}
      {rest.map((item) => (
        <Button
          key={item.id}
          variant="row"
          data-note-action={item.id}
          disabled={item.disabled}
          className="amby-mobile-sheet-row"
          onClick={() => {
            close()
            item.onSelect?.()
          }}
        >
          {item.icon}
          <span>{item.label}</span>
        </Button>
      ))}
    </div>
  )
}
