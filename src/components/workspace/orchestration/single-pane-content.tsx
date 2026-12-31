import * as React from "react"
import { useTranslation } from "react-i18next"
import { motion, useReducedMotion } from "motion/react"
import { Check, Copy, Monitor } from "lucide-react"
import { Button } from "@/components/ui/button"
import { mobileFadeSlideUp, mobileTransition } from "@/lib/motion-config"
import { useIsModuleFailed, useTabKind } from "@/lib/modules/host"
import type { RenameOutcome } from "../file-actions/rename-outcome"
import { MissingTabTarget } from "../missing-tab-target"
import type { LayoutLeafItem } from "../split-tree"
import type { ModuleContext } from "../modules"
import type { Tab } from "../use-tabs-store"
import { useTabsStore } from "../use-tabs-store"
import { useVaultStore } from "../use-vault-store"
import { FolderView } from "../folder-view"
import type { TreeItem } from "../sidebar-tree"
import { PluginRequiredFallback, ModuleRequiredFallback } from "../editor/module-required-fallback"
import { isPluginScopedId } from "@/lib/modules/host/plugin-ids"
import { PluginTabUnavailable } from "../plugins/plugin-tab-unavailable"
import { MobileFilesStart } from "../mobile/mobile-files-start"
import { GraphTabView, LazyEditorFallback, SurfaceSuspense } from "./lazy-surfaces"

export interface SinglePaneContentProps {
  isFocusMode: boolean
  /** Mobile shell routes canvas/sketch/creative to a desktop-only card and omits desktop card chrome. */
  mobile?: boolean
  graphEnabled: boolean
  handleSelect: (fileId: string, displayTitle?: string) => Promise<void>
  treeItems: TreeItem[]
  handleBack: (key?: unknown) => Promise<void> | undefined
  handleOpenInNewTab: (fileId: string) => Promise<void>
  showTagInPanel: (tag: string) => void
  refreshLinkGraph: () => void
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
}

function MobileDesktopOnlyCard({ title, onBack }: { title: string; onBack: () => void }) {
  const { t } = useTranslation()
  const [copied, setCopied] = React.useState(false)
  const copy = () => {
    void navigator.clipboard
      ?.writeText(`[[${title}]]`)
      .then(() => setCopied(true))
      // A blocked clipboard only leaves the button unchanged; the user can retry, nothing else depends on it.
      .catch(() => undefined)
  }
  const reducedMotion = useReducedMotion()
  return (
    <motion.div
      className="amby-mobile-desktop-only"
      data-mobile-desktop-only=""
      initial={reducedMotion ? { opacity: 0 } : mobileFadeSlideUp.initial}
      animate={reducedMotion ? { opacity: 1 } : mobileFadeSlideUp.animate}
      transition={mobileTransition("std", reducedMotion)}
    >
      <div className="amby-mobile-desktop-only-card">
        <span className="amby-mobile-desktop-only-icon" aria-hidden="true">
          <Monitor className="size-6" />
        </span>
        <h2 className="amby-mobile-desktop-only-title">{t("mobile.desktopOnly.title")}</h2>
        <p className="amby-mobile-desktop-only-desc">
          {title ? `«${title}». ` : ""}
          {t("mobile.desktopOnly.description")}
        </p>
        <Button type="button" className="w-full" onClick={copy}>
          {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
          {copied ? t("mobile.desktopOnly.linkCopied") : t("mobile.desktopOnly.copyLink")}
        </Button>
        <Button type="button" variant="outline" className="w-full" onClick={onBack}>
          {t("mobile.desktopOnly.backToList")}
        </Button>
      </div>
    </motion.div>
  )
}

/**
 * Single-pane content router shared by focus mode and the mobile shell: graph, contributed tabs,
 * creative/canvas/sketch (desktop-only card on mobile), folder view, missing target, or cached editors.
 */
export function SinglePaneContent({
  isFocusMode,
  mobile = false,
  graphEnabled,
  handleSelect,
  treeItems,
  handleBack,
  handleOpenInNewTab,
  showTagInPanel,
  refreshLinkGraph,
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
}: SinglePaneContentProps) {
  const { t } = useTranslation()
  const activeTab = useTabsStore((s) => s.tabs.find((tab) => tab.key === s.activeTabKey) ?? null)
  const vault = useVaultStore((s) => s.vault) ?? ""
  const activeContributedTab = useTabKind(activeTab?.kind)
  const creativeFailed = useIsModuleFailed("amby.creative")

  const surfaceClass = mobile
    ? "amby-workspace-surface relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-editor-bg"
    : "amby-workspace-surface relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-line/80 bg-editor-bg"
  const surfaceStyle = mobile ? undefined : { boxShadow: "var(--shadow-editor-surface)" }

  if (
    mobile &&
    activeTab &&
    (activeTab.kind === "creative" ||
      activeTab.kind === "canvas" ||
      activeTab.kind === "sketch" ||
      activeContributedTab)
  ) {
    return <MobileDesktopOnlyCard title={activeTab.title} onBack={() => void handleBack()} />
  }

  if (
    mobile &&
    !activeFolder &&
    (!activeTab || (activeTab.kind === "document" && !activeTab.fileId))
  ) {
    return <MobileFilesStart items={treeItems} onOpen={(id) => void handleSelect(id)} />
  }

  if (activeTab?.kind === "graph") {
    return graphEnabled ? (
      <SurfaceSuspense scope="graph">
        <div className={surfaceClass} style={surfaceStyle}>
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
  }

  if (activeContributedTab && activeTab) {
    return (
      <SurfaceSuspense scope={activeTab.kind} resetKey={activeTab.fileId}>
        <div className={surfaceClass} style={surfaceStyle}>
          {renderContributedTab()}
        </div>
      </SurfaceSuspense>
    )
  }

  if (activeTab && isPluginScopedId(activeTab.kind)) return <PluginTabUnavailable tab={activeTab} />

  if (activeTab?.kind === "creative") {
    return creativeEnabled && !creativeFailed ? (
      <LazyEditorFallback />
    ) : (
      <PluginRequiredFallback
        moduleId="amby.creative"
        moduleName={t("settings.modules.creative")}
        vault={vault}
        onEnableModule={() => setModuleEnabled("creative", true, { vault })}
      />
    )
  }

  if (activeFolder?.type === "folder") {
    return (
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
    )
  }

  if (activeFolderMissing && activeTab) {
    return <MissingTabTarget tabKey={activeTab.key} title={activeTab.title} />
  }

  return renderCachedTabSurfaces(isFocusMode)
}
