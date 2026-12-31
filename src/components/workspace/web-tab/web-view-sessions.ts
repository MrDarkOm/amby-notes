/**
 * The life of the native views, one per web tab. A tab that is only switched away keeps its view,
 * hidden; a closed tab, a tab that shows something else now and a vault switch destroy it.
 */
import { logger } from "@/lib/logger"
import {
  closeWebView,
  navigateWebView,
  openWebView,
  placeWebView,
  type WebViewBounds,
  type WebViewNavigation,
} from "@/lib/storage/web-view"
import { useTabsStore } from "../use-tabs-store"
import { useVaultStore } from "../use-vault-store"

interface Session {
  fileId: string
  address: string
  /** The last placement sent, so that an unchanged frame sends nothing. */
  placed: string
  opened: boolean
  /** Calls of one view run in order: a command must not overtake the creation. */
  queue: Promise<unknown>
}

const sessions = new Map<string, Session>()
let closingAll = Promise.resolve()

/** A lost move or close changes nothing of the person's data; the next frame or load retries it. */
const lost = () => {
  logger.debug("web_tab.call_failed", {})
}

function run(session: Session, call: () => Promise<void>): Promise<void> {
  const next = session.queue.then(call)
  // The caller handles the failure; this copy only keeps the order of the calls.
  session.queue = next.catch(() => undefined)
  return next
}

/** Creates the view on the first call, then moves it; `null` bounds hide it. */
export function showWebView(
  tab: { key: string; fileId: string },
  address: string,
  bounds: WebViewBounds | null,
): Promise<void> {
  let session = sessions.get(tab.key)
  if (session && session.fileId !== tab.fileId) {
    void destroyWebView(tab.key)
    session = undefined
  }
  if (!session) {
    // There is nothing to create for a page that may not be seen yet.
    if (!bounds) return Promise.resolve()
    session = { fileId: tab.fileId, address, placed: "", opened: false, queue: closingAll }
    sessions.set(tab.key, session)
  }
  const placed = JSON.stringify(bounds)
  if (session.placed === placed) return session.queue as Promise<void>
  session.placed = placed
  const current = session
  if (!current.opened && bounds) {
    current.opened = true
    return run(current, () => openWebView(tab.key, address, bounds, true)).catch((error) => {
      if (sessions.get(tab.key) === current) sessions.delete(tab.key)
      throw error
    })
  }
  return run(current, () => placeWebView(tab.key, bounds))
}

export const hideWebView = (tab: { key: string; fileId: string }): void => {
  if (sessions.has(tab.key)) void showWebView(tab, "", null).catch(lost)
}

export const rememberedWebAddress = (tabKey: string): string | undefined =>
  sessions.get(tabKey)?.address

export const hasWebView = (tabKey: string): boolean => sessions.has(tabKey)

export function commandWebView(tabKey: string, navigation: WebViewNavigation): Promise<void> {
  const session = sessions.get(tabKey)
  if (!session) return Promise.resolve()
  if (navigation.action === "load") session.address = navigation.address
  return run(session, () => navigateWebView(tabKey, navigation))
}

export function destroyWebView(tabKey: string): Promise<void> {
  const session = sessions.get(tabKey)
  if (!session) return Promise.resolve()
  sessions.delete(tabKey)
  return run(session, () => closeWebView(tabKey)).catch(lost)
}

export function destroyAllWebViews(): Promise<void> {
  const pending = Array.from(sessions.values(), (session) => session.queue)
  sessions.clear()
  closingAll = Promise.all([closingAll, ...pending])
    .then(() => closeWebView(null))
    .catch(lost)
  return closingAll
}

/** Watches the tabs and the vault for the events that destroy views. */
export function watchWebViewOwners(): () => void {
  const offTabs = useTabsStore.subscribe((state) => {
    for (const [key, session] of sessions) {
      const tab = state.tabs.find((item) => item.key === key)
      if (!tab || tab.kind !== "web" || tab.fileId !== session.fileId) void destroyWebView(key)
    }
  })
  const offVault = useVaultStore.subscribe((state, previous) => {
    if (state.vault !== previous.vault || (state.switching && !previous.switching))
      void destroyAllWebViews()
  })
  return () => {
    offTabs()
    offVault()
  }
}
