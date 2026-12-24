import * as React from "react"
import { errorType, logger } from "@/lib/logger"
import { flushAutosaveGeneration } from "../autosave/autosave-lifecycle"
import { matchesShortcut } from "../keyboard-shortcuts"
import { handlePluginShortcut } from "../plugins/plugin-commands"
import {
  clearWorkspaceUndo,
  hasWorkspaceUndo,
  undoLastWorkspaceAction,
} from "../file-actions/undo-operation"
import { useOverlaysStore } from "../use-overlays-store"
import { useVaultStore } from "../use-vault-store"
import type { useSettingsStore } from "../use-settings-store"

export const AMBY_MANUAL_SAVE_EVENT = "amby:manual-save"

/** The workspace-wide shortcuts, and the undo history that belongs to one vault. */
export function useWorkspaceShortcuts({
  vault,
  shortcuts,
  handleBack,
  handleForward,
  handleNewFileIn,
  handleReopenClosedTab,
  openSettings,
  toggleSidebar,
}: {
  vault: string | null
  shortcuts: ReturnType<typeof useSettingsStore.getState>["prefs"]["shortcuts"]
  handleBack: () => void
  handleForward: () => void
  handleNewFileIn: (parentId: string | null) => void
  handleReopenClosedTab: () => void
  openSettings: () => void
  toggleSidebar: (side: "left" | "right") => void
}) {
  const handleManualSave = React.useCallback(async () => {
    try {
      window.dispatchEvent(new CustomEvent(AMBY_MANUAL_SAVE_EVENT))
      await flushAutosaveGeneration(useVaultStore.getState().generation)
    } catch (error) {
      logger.error("manual_save.failed", { errorType: errorType(error) })
    }
  }, [])

  React.useEffect(() => {
    clearWorkspaceUndo()
  }, [vault])

  // Workspace-wide shortcuts deliberately leave plain typing alone. Native editing
  // shortcuts still belong to the focused editor; these only invoke app navigation
  // and (outside editable surfaces) workspace-level undo.
  React.useEffect(() => {
    const isEditableSurface = (node: EventTarget | null): boolean => {
      if (!(node instanceof HTMLElement)) return false
      if (node.isContentEditable) return true
      return Boolean(
        node.closest(
          "input, textarea, select, [contenteditable='true'], [contenteditable=''], .ProseMirror, .cm-editor, .excalidraw, .react-flow, [data-database-workspace]",
        ),
      )
    }

    const onKey = (event: KeyboardEvent) => {
      if (matchesShortcut(event, shortcuts.save)) {
        event.preventDefault()
        void handleManualSave()
        return
      }
      if (event.defaultPrevented) return

      if (
        (event.ctrlKey || event.metaKey) &&
        !event.altKey &&
        !event.shiftKey &&
        event.code === "KeyZ" &&
        !isEditableSurface(event.target) &&
        !isEditableSurface(document.activeElement) &&
        !document.querySelector('[role="dialog"], [role="alertdialog"]') &&
        hasWorkspaceUndo()
      ) {
        event.preventDefault()
        void undoLastWorkspaceAction()
        return
      }

      if (matchesShortcut(event, shortcuts.quickOpen)) {
        event.preventDefault()
        useOverlaysStore.getState().setQuickOpenMode("current")
      } else if (matchesShortcut(event, shortcuts.search)) {
        event.preventDefault()
        useOverlaysStore.getState().setSearchOpen(true)
      } else if (matchesShortcut(event, shortcuts.newNote)) {
        event.preventDefault()
        handleNewFileIn(null)
      } else if (matchesShortcut(event, shortcuts.toggleLeftSidebar)) {
        event.preventDefault()
        toggleSidebar("left")
      } else if (matchesShortcut(event, shortcuts.toggleRightSidebar)) {
        event.preventDefault()
        toggleSidebar("right")
      } else if (matchesShortcut(event, shortcuts.settings)) {
        event.preventDefault()
        openSettings()
      } else if (matchesShortcut(event, shortcuts.back)) {
        event.preventDefault()
        handleBack()
      } else if (matchesShortcut(event, shortcuts.forward)) {
        event.preventDefault()
        handleForward()
      } else if (matchesShortcut(event, shortcuts.reopenClosedTab)) {
        if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return
        if (useVaultStore.getState().switching) return
        event.preventDefault()
        handleReopenClosedTab()
      } else if (matchesShortcut(event, "Mod+P")) {
        // Printing is removed from Amby; prevent the host WebView from opening a browser print dialog even if quickOpen is rebound.
        event.preventDefault()
      } else {
        handlePluginShortcut(event)
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [
    handleBack,
    handleForward,
    handleManualSave,
    handleNewFileIn,
    handleReopenClosedTab,
    openSettings,
    shortcuts,
    toggleSidebar,
  ])
}
