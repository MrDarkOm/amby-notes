import * as React from "react"
import i18n from "@/lib/i18n"
import type { TabRenderHost } from "@/lib/modules/host/sdk"
import type { NoteTrailProps } from "@/components/workspace/editor/document-header"
import type { PanelRenderProps } from "@/components/workspace/panel-registry"
import { creativeTabTarget, parseCreativeFileId } from "./creative-history"
import { useCreativeNavStore } from "./creative-nav-store"
import { CreativePanel } from "./creative-panel"
import { CreativeNoteTrail } from "./note-trail-header"
import { useProjectStore } from "./project-store"

// Kept lazy in dev/tests to avoid a startup cycle with `use-settings-store` / `app-config`;
// the Vite package build (`codeSplitting: false`) inlines it into `index.js`.
const LazyProjectPage = React.lazy(() =>
  import("./project-page").then((m) => ({ default: m.ProjectPage })),
)

function wireCreativePanelProps(props: PanelRenderProps): PanelRenderProps {
  return {
    ...props,
    onOpenCreativeProject:
      props.onOpenCreativeProject ??
      ((projectId, sectionId) => {
        const target = creativeTabTarget(
          useProjectStore.getState().catalog,
          i18n.t,
          projectId,
          sectionId,
        )
        props.onOpenTab?.(target)
      }),
    onCreativeChanged: props.onCreativeChanged ?? props.onRefreshWorkspace,
  }
}

export function CreativePanelBridge(props: PanelRenderProps) {
  const wired = React.useMemo(() => wireCreativePanelProps(props), [props])
  return <CreativePanel {...wired} />
}

export function CreativeNoteTrailAdapter(props: NoteTrailProps) {
  const onOpenPage =
    props.onOpenPage ??
    (props.onOpenTab
      ? (projectId: string, sectionId?: string) => {
          const target = creativeTabTarget(
            useProjectStore.getState().catalog,
            i18n.t,
            projectId,
            sectionId,
          )
          props.onOpenTab?.(target)
        }
      : undefined)
  return <CreativeNoteTrail {...props} onOpenPage={onOpenPage} />
}

export function CreativeTabSurface({ host }: { host: TabRenderHost }) {
  const location = parseCreativeFileId(host.tab.fileId)
  if (!location) return null
  const { projectId, sectionId } = location
  const root = host.vault?.replace(/[\\/]+$/u, "") ?? ""
  const separator = root.includes("\\") ? "\\" : "/"
  const folderPath = (relative: string) =>
    relative ? `${root}${separator}${relative.split("/").join(separator)}` : root

  const openTarget = (
    id: string,
    section?: string,
    options?: { newTab?: boolean; inPlace?: boolean },
  ) => {
    const target = creativeTabTarget(useProjectStore.getState().catalog, i18n.t, id, section)
    host.onOpenTarget(
      options?.inPlace && id === projectId ? { ...target, title: host.tab.title } : target,
      options,
    )
  }

  return (
    <LazyProjectPage
      key={projectId}
      projectId={projectId}
      section={sectionId}
      onShowSection={(next) => openTarget(projectId, next, { inPlace: true })}
      onOpenProject={(id, section) => openTarget(id, section)}
      onTitle={host.onRetitleTab}
      onOpenNote={host.onOpenNote}
      vaultPath={host.vault}
      onChanged={host.refreshWorkspace}
      onOpenDatabase={(databaseId, title) => host.onOpenDatabase(databaseId, title, true)}
      host={{
        onBack: host.onBack,
        onForward: host.onForward,
        canGoBack: host.canGoBack,
        canGoForward: host.canGoForward,
        isFocusMode: host.isFocusMode,
        onToggleFocusMode: host.onToggleFocusMode,
        focusTabs: host.focusTabs,
        onOpenInNewTab: () => openTarget(projectId, sectionId ?? undefined, { newTab: true }),
        onSplitRight: host.onSplitRight,
        onSplitDown: host.onSplitDown,
        onToggleFavorite: host.onToggleFavorite,
        onShowInExplorer: root ? (relative) => host.onShowInExplorer(relative) : undefined,
        onShowInTree:
          host.vault && root
            ? (relative) => {
                useCreativeNavStore.setState({
                  revealedWorkshop: {
                    vault: host.vault!,
                    folderId: `folder:${folderPath(relative)}`,
                  },
                })
                host.activatePanel("files")
              }
            : undefined,
      }}
    />
  )
}
