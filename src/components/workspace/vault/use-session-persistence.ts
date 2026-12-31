import * as React from "react"
import { isMobileShell } from "@/lib/platform"
import { captureAllViewPositions, positionsForSession } from "../editor/view-position"
import { useTabsStore, type Tab } from "../use-tabs-store"
import { useViewStateStore } from "../use-view-state-store"
import { saveSession, SESSION_SCHEMA_VERSION, type SessionTab } from "../app-config"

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

function comesBack({ kind }: Tab): boolean {
  return kind === "document" || kind === "canvas" || kind === "sketch" || kind === "database"
}

// The last active tab that a restart brings back: the one to select when the app is closed on a
// page that is not saved, such as "What's new" or the graph.
let lastActiveFileId = ""
useTabsStore.subscribe(({ tabs, activeTabKey }) => {
  const active = tabs.find((tab) => tab.key === activeTabKey)
  if (active && comesBack(active)) lastActiveFileId = active.fileId
})

/**
 * The tabs that come back after a restart: pages of vault files, not the graph or plugin pages.
 * Panes are not saved, so a file shown in two panes is named once and does not return as two tabs.
 * Pinned tabs come first in the list, so the pinned one of the two is the one that is named.
 */
function sessionTabs(tabs: readonly Tab[], activeTabKey: string) {
  const entries: SessionTab[] = []
  const named = new Set<string>()
  let activeFileId = ""
  for (const tab of tabs) {
    if (!comesBack(tab)) continue
    const { key, kind, fileId, title, pinned } = tab
    if (!named.has(fileId))
      entries.push({
        fileId,
        title,
        ...(kind === "document" ? {} : { kind: kind as SessionTab["kind"] }),
        ...(pinned ? { pinned } : {}),
      })
    named.add(fileId)
    if (key === activeTabKey) activeFileId = fileId
  }
  if (!activeFileId && named.has(lastActiveFileId)) activeFileId = lastActiveFileId
  return { tabs: entries, activeFileId: activeFileId || (entries[0]?.fileId ?? "") }
}

/** Writes the session of the open tabs now, from the stores. */
export async function saveOpenSession(sessionWriteBlocked: SessionWriteBlocked) {
  const tabsState = useTabsStore.getState()
  const viewState = useViewStateStore.getState()
  const open = sessionTabs(tabsState.tabs, tabsState.activeTabKey)
  if (!sessionWriteBlocked(open.tabs.length))
    await saveSession({
      schemaVersion: SESSION_SCHEMA_VERSION,
      ...open,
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
    const open = sessionTabs(tabs, activeTabKey)
    const save = () =>
      sessionWriteBlocked(open.tabs.length)
        ? Promise.resolve()
        : saveSession({
            schemaVersion: SESSION_SCHEMA_VERSION,
            ...open,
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
