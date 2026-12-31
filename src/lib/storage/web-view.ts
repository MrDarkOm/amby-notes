/**
 * Native page views for the built-in browser module (card 36). Desktop main window on macOS and
 * Windows only: the browser adapter has nothing to stand in for a native view, so every call
 * fails there.
 */
import { commands, type WebViewBounds, type WebViewNavigation } from "@/lib/bindings"
import type { WebData, WebHistory, WebHistoryEntry, WebViewStatus } from "@/lib/bindings"
import { unwrapCommand } from "./ipc-result"

export type {
  WebData,
  WebHistory,
  WebHistoryEntry,
  WebViewBounds,
  WebViewNavigation,
  WebViewStatus,
}

export const openWebView = (
  tabId: string,
  address: string,
  bounds: WebViewBounds,
  visible: boolean,
): Promise<void> => unwrapCommand(commands.webViewOpen(tabId, address, bounds, visible))

/** Without bounds the page is hidden. */
export const placeWebView = (tabId: string, bounds: WebViewBounds | null): Promise<void> =>
  unwrapCommand(commands.webViewPlace(tabId, bounds))

export const navigateWebView = (tabId: string, navigation: WebViewNavigation): Promise<void> =>
  unwrapCommand(commands.webViewNavigate(tabId, navigation))

export const readWebViewStatus = (tabId: string): Promise<WebViewStatus | null> =>
  unwrapCommand<WebViewStatus | null>(commands.webViewStatus(tabId))

/** Without a tab id every page is destroyed. */
export const closeWebView = (tabId: string | null): Promise<void> =>
  unwrapCommand(commands.webViewClose(tabId))

/** Clears the web tabs' own store; the application's is never touched. */
export const clearWebData = (what: WebData): Promise<void> =>
  unwrapCommand(commands.webDataClear(what))

export const listWebHistory = (): Promise<WebHistory> => unwrapCommand(commands.webHistoryList())

export const setWebHistoryRecording = (record: boolean): Promise<void> =>
  unwrapCommand(commands.webHistorySetRecording(record))

/** Without an id the whole history is cleared. */
export const removeWebHistory = (entryId: string | null): Promise<void> =>
  unwrapCommand(commands.webHistoryRemove(entryId))
