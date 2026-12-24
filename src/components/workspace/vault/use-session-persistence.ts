import * as React from "react"
import { isMobileShell } from "@/lib/platform"
import { captureAllViewPositions, positionsForSession } from "../editor/view-position"
import { useTabsStore } from "../use-tabs-store"
import { useViewStateStore } from "../use-view-state-store"
import { saveSession, SESSION_SCHEMA_VERSION } from "../app-config"

const EMPTY_SESSION_MAP: Record<string, string> = {}

export type SessionWriteBlocked = (openDocumentTabs: number) => boolean

/**
 * A restore found none of the saved tabs (the index may still be rebuilding after a cold start).
 * Until a tab is open again, the saved session is not overwritten with an empty one.
 */
export function useEmptyRestoreGuard() {
  const emptyRestoreGuardRef = React.useRef(false)
  const sessionWriteBlocked = React.useCallback<SessionWriteBlocked>((openDocumentTabs) => {
    if (openDocumentTabs > 0) emptyRestoreGuardRef.current = false
    return emptyRestoreGuardRef.current
  }, [])
  return { emptyRestoreGuardRef, sessionWriteBlocked }
}

/** Writes the session of the open tabs now, from the stores. */
export async function saveOpenSession(sessionWriteBlocked: SessionWriteBlocked) {
  const tabsState = useTabsStore.getState()
  const viewState = useViewStateStore.getState()
  const documents = tabsState.tabs.filter((tab) => tab.kind === "document")
  const active = documents.find((tab) => tab.key === tabsState.activeTabKey)
  if (!sessionWriteBlocked(documents.length))
    await saveSession({
      schemaVersion: SESSION_SCHEMA_VERSION,
      tabs: documents.map((tab) => ({ fileId: tab.fileId, title: tab.title })),
      activeFileId: active?.fileId ?? documents[0]?.fileId ?? "",
      viewModes: viewState.viewModes,
      primaryLayers: viewState.primaryLayers,
      contentWidths: viewState.contentWidths,
      databaseTitleLabels: viewState.databaseTitleLabels,
      nestedNotesPlacements: viewState.nestedNotesPlacements,
      locked: [...viewState.lockedFileIds],
      closedTreeIds: [...viewState.closedTreeIds],
      viewPositions: positionsForSession(viewState.viewPositions),
    })
}

/** Debounced writes of tabs and view settings, and the last write of a backgrounded phone. */
export function useSessionPersistence({
  vault,
  ownsPersistence,
  sessionHydratedRef,
  sessionWriteBlocked,
}: {
  vault: string | null
  ownsPersistence: boolean
  sessionHydratedRef: React.RefObject<boolean>
  sessionWriteBlocked: SessionWriteBlocked
}) {
  // For the session persist effect we need reactive reads.
  const tabs = useTabsStore((s) => s.tabs)
  const activeTabKey = useTabsStore((s) => s.activeTabKey)
  const viewModes = useViewStateStore((s) => s.viewModes)
  const contentWidths = useViewStateStore((s) => s.contentWidths ?? EMPTY_SESSION_MAP)
  const databaseTitleLabels = useViewStateStore((s) => s.databaseTitleLabels ?? EMPTY_SESSION_MAP)
  const nestedNotesPlacements = useViewStateStore((s) => s.nestedNotesPlacements)
  const lockedFileIds = useViewStateStore((s) => s.lockedFileIds)
  const primaryLayers = useViewStateStore((s) => s.primaryLayers)

  // Debounced persistence for tabs and device-local view settings.
  // Gated on sessionHydratedRef so loadVault's hydration doesn't echo back.
  // The folded folders are read when saving, not subscribed to: folding one must not re-render
  // the whole workspace. Their own subscription below saves them through the same writer.
  const saveSessionRef = React.useRef<(() => void) | null>(null)
  React.useEffect(() => {
    if (!ownsPersistence || !vault || !sessionHydratedRef.current) return
    const docTabs = tabs.filter((t) => t.kind === "document")
    const entries = docTabs.map((t) => ({ fileId: t.fileId, title: t.title }))
    const active = docTabs.find((t) => t.key === activeTabKey)
    const save = () =>
      sessionWriteBlocked(docTabs.length)
        ? Promise.resolve()
        : saveSession({
            schemaVersion: SESSION_SCHEMA_VERSION,
            tabs: entries,
            activeFileId: active?.fileId ?? entries[0]?.fileId ?? "",
            viewModes,
            primaryLayers,
            contentWidths,
            databaseTitleLabels,
            nestedNotesPlacements,
            locked: [...lockedFileIds],
            closedTreeIds: [...useViewStateStore.getState().closedTreeIds],
            viewPositions: positionsForSession(useViewStateStore.getState().viewPositions),
          })
    saveSessionRef.current = save
    const timer = setTimeout(save, 400)
    return () => {
      clearTimeout(timer)
      saveSessionRef.current = null
    }
  }, [
    vault,
    tabs,
    activeTabKey,
    viewModes,
    primaryLayers,
    contentWidths,
    databaseTitleLabels,
    nestedNotesPlacements,
    lockedFileIds,
    ownsPersistence,
    sessionHydratedRef,
    sessionWriteBlocked,
  ])
  React.useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const unsubscribe = useViewStateStore.subscribe((state, previous) => {
      if (
        state.closedTreeIds === previous.closedTreeIds &&
        state.viewPositions === previous.viewPositions
      )
        return
      clearTimeout(timer)
      timer = setTimeout(
        () => saveSessionRef.current?.(),
        state.viewPositions === previous.viewPositions ? 400 : 1000,
      )
    })
    return () => {
      unsubscribe()
      clearTimeout(timer)
    }
  }, [])

  // The phone OS can kill a backgrounded app without a warning. Write the place the person was
  // at (scroll and caret of every open note) as the page is hidden, not on the next debounce.
  React.useEffect(() => {
    if (!isMobileShell()) return
    const flushPositions = () => {
      captureAllViewPositions()
      saveSessionRef.current?.()
    }
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flushPositions()
    }
    document.addEventListener("visibilitychange", onVisibility)
    window.addEventListener("pagehide", flushPositions)
    return () => {
      document.removeEventListener("visibilitychange", onVisibility)
      window.removeEventListener("pagehide", flushPositions)
    }
  }, [])
}
