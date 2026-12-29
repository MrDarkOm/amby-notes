"use client"

import * as React from "react"
import { useTranslation } from "react-i18next"
import { cn } from "@/lib/utils"
import type { PanelDef, PanelId, PanelRenderProps, Side } from "./panel-registry"
import { findPanelDef } from "./panel-definitions"
import { PanelSideContext, useFilesWorkspaceShown } from "./panels/files-workspace-row"
import { PanelFootLine } from "./panels/panel-foot-line"
import { SurfaceErrorBoundary } from "./surface-error-boundary"
import { useSettingsStore } from "./use-settings-store"

interface PanelHostProps {
  side: Side
  activeId: PanelId | null
  props: PanelRenderProps
  flush?: boolean
  /** True while the surrounding side panel is collapsed; pauses hidden panel updates. */
  hidden?: boolean
  /** Panels to warm-mount in the background after startup so their first open does not stutter. */
  preloadIds?: readonly PanelId[]
}

interface PanelSlotProps {
  definition: PanelDef
  props: PanelRenderProps
  active: boolean
}

/**
 * Hidden panels keep their last rendered subtree. Workspace props change with
 * the active note, but there is no reason to update every panel the user has
 * visited until that panel becomes visible again.
 */
const PanelContent = React.memo(
  function PanelContent({ definition, props }: PanelSlotProps) {
    return definition.render(props)
  },
  (previous, next) => {
    if (!next.active) return true
    return (
      previous.definition === next.definition &&
      previous.props === next.props &&
      previous.active === next.active
    )
  },
)

/** Thin wrapper around the active PanelDef.render. Provides shared chrome. */
export function PanelHost({
  side,
  activeId,
  props,
  flush = false,
  hidden = false,
  preloadIds,
}: PanelHostProps) {
  const { t } = useTranslation()
  const workspacePinned = useSettingsStore((state) => state.prefs.pinWorkspace)
  const filesWorkspaceShown = useFilesWorkspaceShown(side)
  // Pinned, the workspace closes every panel of the left side; on the right only the file panel.
  const footShown =
    workspacePinned && (side === "left" || (activeId === "files" && filesWorkspaceShown))
  const foot = footShown ? props.workspaceSwitcher : null
  // Keep panels mounted after their first visit. History and properties both
  // own async data and scrollable content; remounting them on every activity
  // button click makes the switch feel like a reload.
  const [visitedIds, setVisitedIds] = React.useState<PanelId[]>(() => (activeId ? [activeId] : []))
  React.useEffect(() => {
    if (!activeId) return
    setVisitedIds((current) => (current.includes(activeId) ? current : [...current, activeId]))
  }, [activeId])

  // Warm-mount requested panels (e.g. "files") once the initial note paint is idle so opening the
  // files section for the first time does not freeze on tree + workshop mount.
  React.useEffect(() => {
    if (!preloadIds || preloadIds.length === 0) return
    const missing = preloadIds.filter((id) => !visitedIds.includes(id))
    if (missing.length === 0) return
    const warm = () => {
      setVisitedIds((current) => {
        const toAdd = preloadIds.filter((id) => !current.includes(id))
        return toAdd.length > 0 ? [...current, ...toAdd] : current
      })
    }
    if (typeof window !== "undefined" && typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(warm, { timeout: 600 })
      return () => window.cancelIdleCallback(id)
    }
    const timer = globalThis.setTimeout(warm, 120)
    return () => globalThis.clearTimeout(timer)
  }, [preloadIds, visitedIds])

  const visibleIds = new Set(visitedIds)
  if (activeId) visibleIds.add(activeId)
  const cachedDefs = Array.from(visibleIds)
    .map((id) => findPanelDef(id))
    .filter((definition): definition is PanelDef => Boolean(definition))
  return (
    <div
      data-panel-side={side}
      className={`amby-panel-shell mt-0 min-h-0 rounded-xl ${
        flush
          ? "h-full w-full"
          : `mb-2 h-[calc(100%-0.5rem)] w-[calc(100%-0.5rem)] ${side === "left" ? "ml-0 mr-2" : "ml-2 mr-0"}`
      }`}
    >
      <div className="amby-panel-host relative flex h-full min-h-0 flex-col overflow-hidden rounded-xl border border-line/80">
        <div className="relative flex min-h-0 flex-1 flex-col">
          {cachedDefs.length > 0 ? (
            cachedDefs.map((definition) => {
              const active = !hidden && definition.id === activeId
              return (
                <div
                  key={definition.id}
                  aria-hidden={!active}
                  className={
                    active
                      ? "flex h-full min-h-0 flex-col"
                      : "invisible pointer-events-none absolute inset-0 flex h-full min-h-0 flex-col"
                  }
                >
                  <SurfaceErrorBoundary scope={`panel:${definition.id}`}>
                    <PanelSideContext.Provider value={side}>
                      <PanelContent definition={definition} props={props} active={active} />
                    </PanelSideContext.Provider>
                  </SurfaceErrorBoundary>
                </div>
              )
            })
          ) : (
            <div className="flex h-full items-center justify-center px-4 text-center">
              <p className="text-2xs text-fg-muted">{t("panelHost.noPanel")}</p>
            </div>
          )}
        </div>
        {foot && (
          <div className={cn("shrink-0", hidden && "invisible")} data-workspace-switcher="">
            <PanelFootLine />
            {foot}
          </div>
        )}
      </div>
    </div>
  )
}
