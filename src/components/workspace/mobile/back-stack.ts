/** What the shell currently has open that one Android Back press can dismiss. */
export interface BackState {
  /** The soft keyboard is showing (Android normally consumes this Back itself). */
  keyboardOpen: boolean
  /** A dialog, menu or popover that is not the shell's own sheet or panel. */
  overlayOpen: boolean
  /** The full-screen search screen is showing. */
  searchOpen: boolean
  tabMenuOpen: boolean
  sheetOpen: boolean
  panelOpen: boolean
  pathExpanded: boolean
  /** The active tab has note history to go back to. */
  canGoBack: boolean
}

export type BackAction =
  | "dismiss-keyboard"
  | "dismiss-overlay"
  | "close-search"
  | "close-tab-menu"
  | "close-sheet"
  | "close-panel"
  | "collapse-path"
  | "history-back"
  | "background"

/**
 * One Back press: keyboard, topmost overlay, search screen, tab menu, sheet, side panel, expanded path, note
 * history, then (root) the app goes to the background. The activity is never finished.
 */
export function resolveBack(state: BackState): BackAction {
  if (state.keyboardOpen) return "dismiss-keyboard"
  if (state.overlayOpen) return "dismiss-overlay"
  if (state.searchOpen) return "close-search"
  if (state.tabMenuOpen) return "close-tab-menu"
  if (state.sheetOpen) return "close-sheet"
  if (state.panelOpen) return "close-panel"
  if (state.pathExpanded) return "collapse-path"
  if (state.canGoBack) return "history-back"
  return "background"
}
