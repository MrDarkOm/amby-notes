import { create } from "zustand"
import { newTabKey } from "./workspace-tree-utils"
import { logger } from "@/lib/logger"
import { useVaultStore } from "./use-vault-store"
import { tabsLosingEditor } from "./mounted-editors"
import { flushEditorsOfTab } from "./tiptap/editor-serialization-lifecycle"
import {
  createInitialPaneLeaf,
  DEFAULT_PANE_ID,
  findPaneLeaf,
  findPaneLeafByTabKey,
  listPaneLeaves,
  newPaneId,
  reconcilePaneTree,
  removePaneLeaf,
  splitPaneLeaf,
  updatePaneLeaf,
  updateSplitRatio,
  type PaneNode,
  type SplitDirection,
} from "./split-tree"

import type { TabKind } from "@/lib/modules/host/tab-types"

export type { TabKind }

/** The link graph is a page of its own: it has no file, so tabs and history name it by this id. */
export const GRAPH_TAB_FILE_ID = "__graph__"

import type { Tab, TabTarget } from "@/lib/modules/host/tab-types"
export type { Tab, TabTarget } from "@/lib/modules/host/tab-types"

interface ClosedTab {
  tab: Omit<Tab, "key">
  paneId: string
  index: number
}

const MAX_CLOSED_TABS = 20

/** How `openItem` treats the tabs that are already open. */
interface OpenItemOptions {
  /**
   * Steps the active tab to the target even where another tab of the pane shows it already: a
   * step within a page (a workshop section) must not jump to a different tab.
   */
  inPlace?: boolean
}

type Updater<T> = T | ((prev: T) => T)

function resolve<T>(updater: Updater<T>, prev: T): T {
  return typeof updater === "function" ? (updater as (p: T) => T)(prev) : updater
}

export interface SplitPaneOptions {
  paneId?: string
  tabKey?: string
  target?: TabTarget
  placement?: "before" | "after"
  /** When true, moves `tabKey` out of its origin pane if that pane has multiple tabs. */
  moveTab?: boolean
}

interface TabsStore {
  tabs: Tab[]
  activeTabKey: string
  rootPane: PaneNode
  activePaneId: string
  recentlyClosed: ClosedTab[]
  setTabs: (updater: Updater<Tab[]>) => void
  setActiveTabKey: (updater: Updater<string>) => void
  /** Shows another entry of a tab's own history. False when the tab has to stay (see `change`). */
  stepTab: (tabKey: string, target: TabTarget, historyIndex: number) => boolean
  openOrActivateSingletonTab: (tab: Tab) => string
  /** Ordinary navigation reuses an open tab in the active pane or replaces the active one. */
  openItem: (target: TabTarget, inNewTab?: boolean, options?: OpenItemOptions) => void
  focusPane: (paneId: string) => void
  selectTabInPane: (paneId: string, tabKey: string) => void
  splitPane: (direction: SplitDirection, options?: SplitPaneOptions) => string | null
  moveTabToPane: (tabKey: string, targetPaneId: string, targetIndex?: number) => void
  closeTab: (tabKey: string) => void
  /** Closes every tab that is not pinned. */
  closeAllTabs: () => void
  /** Closes the pane's tabs except this one and the pinned ones. */
  closeOtherTabsInPane: (paneId: string, keepTabKey: string) => void
  closePane: (paneId: string) => void
  setTabPinned: (tabKey: string, pinned: boolean) => void
  reopenClosedTab: (canRestore: (target: TabTarget) => boolean) => boolean
  setSplitRatio: (splitId: string, ratio: number) => void
  unsplitAll: () => void
}

/**
 * Moves `tabKey` inside the flat tab list so it sits where it does in `paneKeys`: just before
 * the pane tab that follows it, or just after the one that precedes it. The header lists tabs
 * in this flat order (a pane shows the subset it holds), so a reorder inside a pane has to
 * reach it too, not only the pane's own key list.
 */
function placeTabLike(tabs: Tab[], tabKey: string, paneKeys: readonly string[]): Tab[] {
  const moving = tabs.find((tab) => tab.key === tabKey)
  const at = paneKeys.indexOf(tabKey)
  if (!moving || at === -1) return tabs
  const rest = tabs.filter((tab) => tab.key !== tabKey)
  const nextKey = paneKeys[at + 1]
  const prevKey = paneKeys[at - 1]
  let index: number
  if (nextKey !== undefined) index = rest.findIndex((tab) => tab.key === nextKey)
  else if (prevKey !== undefined) index = rest.findIndex((tab) => tab.key === prevKey) + 1
  else return tabs
  if (index < 0) return tabs
  const next = [...rest.slice(0, index), moving, ...rest.slice(index)]
  return next.every((tab, i) => tab === tabs[i]) ? tabs : next
}

function matchesTarget(tab: Tab, target: TabTarget): boolean {
  return (
    (tab.kind === target.kind && tab.fileId === target.fileId) ||
    (tab.fileId.replace(/^(database|canvas|sketch|creative):/u, "") ===
      target.fileId.replace(/^(database|canvas|sketch|creative):/u, "") &&
      tab.fileId.length > 0 &&
      target.fileId.length > 0 &&
      (tab.kind === target.kind ||
        ((tab.kind === "document" || tab.kind === "database") &&
          (target.kind === "document" || target.kind === "database"))))
  )
}

function rememberClosedTabs(state: TabsStore, closingKeys: ReadonlySet<string>): ClosedTab[] {
  const tabsByKey = new Map(state.tabs.map((tab) => [tab.key, tab]))
  const stack = [...state.recentlyClosed]
  for (const pane of listPaneLeaves(state.rootPane)) {
    // Close from right to left so undoing a batch restores the original slots in order.
    for (let index = pane.tabKeys.length - 1; index >= 0; index--) {
      const key = pane.tabKeys[index]
      if (!closingKeys.has(key)) continue
      const tab = tabsByKey.get(key)
      if (!tab || tab.kind === "web") continue
      const { kind, fileId, title, history, historyIndex, pinned } = tab
      stack.push({
        tab: {
          kind,
          fileId,
          title,
          history: [...history],
          historyIndex,
          ...(pinned ? { pinned } : {}),
        },
        paneId: pane.id,
        index,
      })
    }
  }
  return stack.slice(-MAX_CLOSED_TABS)
}

/**
 * Pinned tabs stand first, in the list and in every pane, whatever a change did with the order.
 * What is in order already is returned as it is, so nothing re-renders for it.
 */
function pinnedFirst(state: TabsStore, patch: Partial<TabsStore>): Partial<TabsStore> {
  if (!patch.tabs && !patch.rootPane) return patch
  const tabs = patch.tabs ?? state.tabs
  const pinned = new Set(tabs.filter((tab) => tab.pinned).map((tab) => tab.key))
  if (pinned.size === 0) return patch
  const inOrder = (keys: readonly string[]) =>
    keys.every((key, i) => i === 0 || !pinned.has(key) || pinned.has(keys[i - 1]))
  const sorted = <T>(items: readonly T[], keyOf: (item: T) => string): T[] => [
    ...items.filter((item) => pinned.has(keyOf(item))),
    ...items.filter((item) => !pinned.has(keyOf(item))),
  ]
  const next = { ...patch }
  if (!inOrder(tabs.map((tab) => tab.key))) next.tabs = sorted(tabs, (tab) => tab.key)
  let rootPane = patch.rootPane ?? state.rootPane
  for (const leaf of listPaneLeaves(rootPane)) {
    if (inOrder(leaf.tabKeys)) continue
    rootPane = updatePaneLeaf(rootPane, leaf.id, (l) => ({
      ...l,
      tabKeys: sorted(l.tabKeys, (key) => key),
    }))
  }
  if (rootPane !== state.rootPane) next.rootPane = rootPane
  return next
}

type TabsChange = (state: TabsStore) => Partial<TabsStore>

/** The first tab that would lose an editor holding text that cannot be written. */
function tabKeepingUnwrittenText(state: TabsStore, patch: Partial<TabsStore>): string | null {
  const losing = tabsLosingEditor(state, { ...state, ...patch })
  return losing.find((tabKey) => !flushEditorsOfTab(tabKey)) ?? null
}

function activateTab(state: TabsStore, tabKey: string): Partial<TabsStore> {
  const currentLeaf = findPaneLeaf(state.rootPane, state.activePaneId)
  const leaf = currentLeaf?.tabKeys.includes(tabKey)
    ? currentLeaf
    : findPaneLeafByTabKey(state.rootPane, tabKey)
  if (!leaf) return { activeTabKey: tabKey }
  return {
    activeTabKey: tabKey,
    activePaneId: leaf.id,
    rootPane: updatePaneLeaf(state.rootPane, leaf.id, (l) => ({ ...l, activeTabKey: tabKey })),
  }
}

type SetTabs = (patch: Partial<TabsStore> | TabsChange) => void
/** Makes a change and says whether it was made; `instead` is tried when it cannot be. */
type ChangeTabs = (compute: TabsChange, instead?: TabsChange) => boolean

/**
 * What the person does with tabs goes through `change`. An editor whose text cannot be written as
 * Markdown is the only copy of that text, so a change that would unmount it is not made: its tab
 * is shown instead, with the notice that says why. `setTabs` is for what cannot be refused (a
 * deleted note, another vault).
 */
function keepingUnwrittenText(create: (set: SetTabs, change: ChangeTabs) => TabsStore) {
  return (write: SetTabs, get: () => TabsStore): TabsStore => {
    const set: SetTabs = (patch) =>
      write((state) => pinnedFirst(state, typeof patch === "function" ? patch(state) : patch))
    const change: ChangeTabs = (compute, instead) => {
      const state = get()
      const patch = compute(state)
      const keeping = tabKeepingUnwrittenText(state, patch)
      if (keeping === null) {
        set(patch)
        return true
      }
      if (instead) return change(instead)
      const shown = activateTab(state, keeping)
      if (tabKeepingUnwrittenText(state, shown) === null) set(shown)
      return false
    }
    return create(set, change)
  }
}

const createTabs = (set: SetTabs, change: ChangeTabs): TabsStore => ({
  tabs: [],
  activeTabKey: "",
  rootPane: createInitialPaneLeaf([], "", DEFAULT_PANE_ID),
  activePaneId: DEFAULT_PANE_ID,
  recentlyClosed: [],

  setTabs: (updater) =>
    set((s) => {
      const tabs = resolve(updater, s.tabs)
      const reconciled = reconcilePaneTree(
        s.rootPane,
        tabs.map((t) => t.key),
        s.activePaneId,
        s.activeTabKey,
      )
      return {
        tabs,
        ...reconciled,
      }
    }),

  setActiveTabKey: (updater) =>
    void change((s) => {
      const nextKey = resolve(updater, s.activeTabKey)
      if (nextKey !== s.activeTabKey) {
        const nextTab = s.tabs.find((t) => t.key === nextKey)
        logger.info("tab.switch", {
          from: s.activeTabKey || undefined,
          to: nextKey,
          title: nextTab?.title,
          fileId: nextTab?.fileId,
          kind: nextTab?.kind,
        })
      }
      return nextKey ? activateTab(s, nextKey) : { activeTabKey: "" }
    }),

  stepTab: (tabKey, target, historyIndex) =>
    change((state) => ({
      tabs: state.tabs.map((tab) =>
        tab.key === tabKey ? { ...tab, ...target, historyIndex } : tab,
      ),
    })),

  focusPane: (paneId) =>
    set((s) => {
      const leaf = findPaneLeaf(s.rootPane, paneId)
      if (!leaf) return {}
      const nextActiveKey = leaf.activeTabKey || leaf.tabKeys[leaf.tabKeys.length - 1] || ""
      if (s.activePaneId === paneId && s.activeTabKey === nextActiveKey) return {}
      return {
        activePaneId: paneId,
        activeTabKey: nextActiveKey,
      }
    }),

  selectTabInPane: (paneId, tabKey) =>
    void change((s) => {
      const leaf = findPaneLeaf(s.rootPane, paneId)
      if (!leaf || !leaf.tabKeys.includes(tabKey)) return {}
      if (tabKey !== s.activeTabKey) {
        const nextTab = s.tabs.find((t) => t.key === tabKey)
        logger.info("tab.switch", {
          from: s.activeTabKey || undefined,
          to: tabKey,
          title: nextTab?.title,
          fileId: nextTab?.fileId,
          kind: nextTab?.kind,
        })
      }
      const rootPane = updatePaneLeaf(s.rootPane, paneId, (l) => ({
        ...l,
        activeTabKey: tabKey,
      }))
      return {
        rootPane,
        activePaneId: paneId,
        activeTabKey: tabKey,
      }
    }),

  openItem: (target, inNewTab = false, options) => {
    logger.info("tab.open_item", {
      kind: target.kind,
      fileId: target.fileId,
      title: target.title,
      inNewTab,
    })
    const open = (state: TabsStore, inNewTab: boolean): Partial<TabsStore> => {
      const leaves = listPaneLeaves(state.rootPane)
      const activeLeaf =
        findPaneLeaf(state.rootPane, state.activePaneId) ??
        findPaneLeafByTabKey(state.rootPane, state.activeTabKey) ??
        leaves[0]
      const activePaneTabKeySet = new Set(activeLeaf?.tabKeys ?? [])
      const activePaneTabs =
        leaves.length > 1
          ? state.tabs.filter((tab) => activePaneTabKeySet.has(tab.key))
          : state.tabs
      const effectiveActiveKey = activeLeaf?.activeTabKey || state.activeTabKey
      const active =
        activePaneTabs.find((tab) => tab.key === effectiveActiveKey) ??
        state.tabs.find((tab) => tab.key === state.activeTabKey)

      if (!inNewTab) {
        const existing =
          active && matchesTarget(active, target)
            ? active
            : options?.inPlace
              ? undefined
              : activePaneTabs.find((t) => matchesTarget(t, target))
        if (existing) {
          if (existing.key !== state.activeTabKey) {
            logger.info("tab.switch", {
              from: state.activeTabKey || undefined,
              to: existing.key,
              title: existing.title,
              fileId: existing.fileId,
              kind: target.kind,
            })
          }
          const needsUpdate = existing.kind !== target.kind || existing.title !== target.title
          const nextTabs = needsUpdate
            ? state.tabs.map((t) =>
                t.key === existing.key ? { ...t, kind: target.kind, title: target.title } : t,
              )
            : state.tabs
          const containingLeaf =
            activeLeaf && activeLeaf.tabKeys.includes(existing.key)
              ? activeLeaf
              : findPaneLeafByTabKey(state.rootPane, existing.key)
          const rootPane = containingLeaf
            ? updatePaneLeaf(state.rootPane, containingLeaf.id, (l) => ({
                ...l,
                activeTabKey: existing.key,
              }))
            : state.rootPane
          return {
            ...(needsUpdate ? { tabs: nextTabs } : {}),
            activeTabKey: existing.key,
            activePaneId: containingLeaf?.id ?? state.activePaneId,
            rootPane,
          }
        }
        // A pinned tab keeps its page; another one opens beside it.
        if (active?.pinned) {
          const open = options?.inPlace && activePaneTabs.find((t) => matchesTarget(t, target))
          if (open) return activateTab(state, open.key)
        } else if (active) {
          const history = active.history.length
            ? active.history.slice(0, active.historyIndex + 1)
            : active.kind === "database" || active.kind === "canvas" || active.kind === "sketch"
              ? []
              : [active.fileId]
          history.push(target.fileId)
          return {
            tabs: state.tabs.map((tab) =>
              tab.key === active.key
                ? { ...tab, ...target, history, historyIndex: history.length - 1 }
                : tab,
            ),
          }
        }
      }
      const tab: Tab = {
        ...target,
        key: newTabKey(),
        history: [target.fileId],
        historyIndex: 0,
      }
      const nextTabs = [...state.tabs, tab]
      const targetLeafId = activeLeaf?.id ?? DEFAULT_PANE_ID
      const rootPane = findPaneLeaf(state.rootPane, targetLeafId)
        ? updatePaneLeaf(state.rootPane, targetLeafId, (l) => ({
            ...l,
            tabKeys: [...l.tabKeys, tab.key],
            activeTabKey: tab.key,
          }))
        : createInitialPaneLeaf([tab.key], tab.key, targetLeafId)
      return {
        tabs: nextTabs,
        activeTabKey: tab.key,
        activePaneId: targetLeafId,
        rootPane,
      }
    }
    // The tab in the way keeps its text and the item opens beside it.
    change(
      (state) => open(state, inNewTab),
      (state) => open(state, true),
    )
  },

  openOrActivateSingletonTab: (tab) => {
    logger.info("tab.open_singleton", {
      kind: tab.kind,
      fileId: tab.fileId,
      title: tab.title,
    })
    let activeKey = tab.key
    change((state) => {
      const existing = state.tabs.find(
        (candidate) => candidate.kind === tab.kind && candidate.fileId === tab.fileId,
      )
      if (existing) {
        activeKey = existing.key
        const leaf = findPaneLeafByTabKey(state.rootPane, existing.key)
        const rootPane = leaf
          ? updatePaneLeaf(state.rootPane, leaf.id, (l) => ({
              ...l,
              activeTabKey: existing.key,
            }))
          : state.rootPane
        return {
          activeTabKey: existing.key,
          activePaneId: leaf?.id ?? state.activePaneId,
          rootPane,
        }
      }
      const nextTabs = [...state.tabs, tab]
      const targetLeaf =
        findPaneLeaf(state.rootPane, state.activePaneId) ?? listPaneLeaves(state.rootPane)[0]
      const targetLeafId = targetLeaf?.id ?? DEFAULT_PANE_ID
      const rootPane = targetLeaf
        ? updatePaneLeaf(state.rootPane, targetLeafId, (l) => ({
            ...l,
            tabKeys: [...l.tabKeys, tab.key],
            activeTabKey: tab.key,
          }))
        : createInitialPaneLeaf([tab.key], tab.key, targetLeafId)
      return {
        tabs: nextTabs,
        activeTabKey: tab.key,
        activePaneId: targetLeafId,
        rootPane,
      }
    })
    return activeKey
  },

  splitPane: (direction, options) => {
    let createdPaneId: string | null = null
    const split = change((state) => {
      const leaves = listPaneLeaves(state.rootPane)
      const targetLeaf =
        (options?.paneId ? findPaneLeaf(state.rootPane, options.paneId) : null) ??
        findPaneLeaf(state.rootPane, state.activePaneId) ??
        leaves[0]
      if (!targetLeaf) return {}
      const placement = options?.placement ?? "after"

      // Case 1: Opening a specific TabTarget into a new split pane
      if (options?.target) {
        const newTab: Tab = {
          ...options.target,
          key: newTabKey(),
          history: [options.target.fileId],
          historyIndex: 0,
        }
        // If the entire workspace had no open tabs yet, open inside the existing pane.
        if (state.tabs.length === 0) {
          createdPaneId = targetLeaf.id
          return {
            tabs: [newTab],
            activeTabKey: newTab.key,
            activePaneId: targetLeaf.id,
            rootPane: createInitialPaneLeaf([newTab.key], newTab.key, targetLeaf.id),
          }
        }
        const newLeafId = newPaneId("pane")
        createdPaneId = newLeafId
        const newLeaf = createInitialPaneLeaf([newTab.key], newTab.key, newLeafId)
        const rootPane = splitPaneLeaf(state.rootPane, targetLeaf.id, direction, placement, newLeaf)
        return {
          tabs: [...state.tabs, newTab],
          activeTabKey: newTab.key,
          activePaneId: newLeafId,
          rootPane,
        }
      }

      const sourceTabKey =
        options?.tabKey || targetLeaf.activeTabKey || state.activeTabKey || state.tabs[0]?.key
      const sourceTab = state.tabs.find((t) => t.key === sourceTabKey)
      if (!sourceTab) return {}

      const originLeaf = findPaneLeafByTabKey(state.rootPane, sourceTab.key) ?? targetLeaf
      const canMoveExistingTab =
        Boolean(options?.moveTab) &&
        (originLeaf.tabKeys.length > 1 || (originLeaf.id !== targetLeaf.id && leaves.length > 1))

      if (canMoveExistingTab) {
        const newLeafId = newPaneId("pane")
        createdPaneId = newLeafId
        const newLeaf = createInitialPaneLeaf([sourceTab.key], sourceTab.key, newLeafId)

        let treeWithoutMovedTab: PaneNode = state.rootPane
        if (originLeaf.tabKeys.length > 1) {
          const remainingKeys = originLeaf.tabKeys.filter((k) => k !== sourceTab.key)
          const nextOriginActive =
            originLeaf.activeTabKey === sourceTab.key
              ? (remainingKeys[remainingKeys.length - 1] ?? "")
              : originLeaf.activeTabKey
          treeWithoutMovedTab = updatePaneLeaf(state.rootPane, originLeaf.id, (l) => ({
            ...l,
            tabKeys: remainingKeys,
            activeTabKey: nextOriginActive,
          }))
        } else if (originLeaf.id !== targetLeaf.id) {
          treeWithoutMovedTab = removePaneLeaf(state.rootPane, originLeaf.id)
        }

        const rootPane = splitPaneLeaf(
          treeWithoutMovedTab,
          targetLeaf.id,
          direction,
          placement,
          newLeaf,
        )
        return {
          rootPane,
          activePaneId: newLeafId,
          activeTabKey: sourceTab.key,
        }
      }

      // Default: clone the tab into the new split pane so both panes remain populated
      const clonedTab: Tab = {
        ...sourceTab,
        key: newTabKey(),
        history: [...sourceTab.history],
      }
      delete clonedTab.pinned
      const newLeafId = newPaneId("pane")
      createdPaneId = newLeafId
      const newLeaf = createInitialPaneLeaf([clonedTab.key], clonedTab.key, newLeafId)
      const rootPane = splitPaneLeaf(state.rootPane, targetLeaf.id, direction, placement, newLeaf)
      return {
        tabs: [...state.tabs, clonedTab],
        activeTabKey: clonedTab.key,
        activePaneId: newLeafId,
        rootPane,
      }
    })
    return split ? createdPaneId : null
  },

  moveTabToPane: (tabKey, targetPaneId, targetIndex) =>
    void change((state) => {
      const tab = state.tabs.find((t) => t.key === tabKey)
      const targetLeaf = findPaneLeaf(state.rootPane, targetPaneId)
      const originLeaf = findPaneLeafByTabKey(state.rootPane, tabKey)
      if (!tab || !targetLeaf || !originLeaf) return {}

      if (originLeaf.id === targetLeaf.id) {
        if (targetIndex === undefined) {
          return {
            activePaneId: targetPaneId,
            activeTabKey: tabKey,
            rootPane: updatePaneLeaf(state.rootPane, targetPaneId, (l) => ({
              ...l,
              activeTabKey: tabKey,
            })),
          }
        }
        // `targetIndex` is a slot among the tabs as they are now, the moved one included; once it
        // is lifted out, every slot after its old place is one lower.
        const filtered = originLeaf.tabKeys.filter((k) => k !== tabKey)
        const from = originLeaf.tabKeys.indexOf(tabKey)
        const slot = from !== -1 && from < targetIndex ? targetIndex - 1 : targetIndex
        const clampedIdx = Math.max(0, Math.min(filtered.length, slot))
        filtered.splice(clampedIdx, 0, tabKey)
        return {
          activePaneId: targetPaneId,
          activeTabKey: tabKey,
          tabs: placeTabLike(state.tabs, tabKey, filtered),
          rootPane: updatePaneLeaf(state.rootPane, targetPaneId, (l) => ({
            ...l,
            tabKeys: filtered,
            activeTabKey: tabKey,
          })),
        }
      }

      let nextRoot: PaneNode
      if (originLeaf.tabKeys.length <= 1) {
        nextRoot = removePaneLeaf(state.rootPane, originLeaf.id)
      } else {
        const remaining = originLeaf.tabKeys.filter((k) => k !== tabKey)
        const nextOriginActive =
          originLeaf.activeTabKey === tabKey
            ? (remaining[remaining.length - 1] ?? "")
            : originLeaf.activeTabKey
        nextRoot = updatePaneLeaf(state.rootPane, originLeaf.id, (l) => ({
          ...l,
          tabKeys: remaining,
          activeTabKey: nextOriginActive,
        }))
      }

      let targetKeys: string[] = []
      nextRoot = updatePaneLeaf(nextRoot, targetPaneId, (l) => {
        const without = l.tabKeys.filter((k) => k !== tabKey)
        if (targetIndex !== undefined) {
          const idx = Math.max(0, Math.min(without.length, targetIndex))
          without.splice(idx, 0, tabKey)
        } else {
          without.push(tabKey)
        }
        targetKeys = without
        return {
          ...l,
          tabKeys: without,
          activeTabKey: tabKey,
        }
      })

      return {
        tabs: placeTabLike(state.tabs, tabKey, targetKeys),
        rootPane: nextRoot,
        activePaneId: targetPaneId,
        activeTabKey: tabKey,
      }
    }),

  closeTab: (tabKey) =>
    void change((state) => {
      if (!state.tabs.some((tab) => tab.key === tabKey)) return state
      const tabs = state.tabs.filter((tab) => tab.key !== tabKey)
      const pane = findPaneLeafByTabKey(state.rootPane, tabKey)
      const remainingInPane = pane?.tabKeys.filter((key) => key !== tabKey) ?? []
      // The neighbour takes over: the next tab, or the previous one after the last.
      const at = pane?.tabKeys.indexOf(tabKey) ?? -1
      const preferredKey =
        state.activeTabKey === tabKey
          ? (remainingInPane[at] ?? remainingInPane[at - 1] ?? tabs[tabs.length - 1]?.key)
          : state.activeTabKey
      return {
        tabs,
        recentlyClosed: rememberClosedTabs(state, new Set([tabKey])),
        ...reconcilePaneTree(
          state.rootPane,
          tabs.map((tab) => tab.key),
          state.activePaneId,
          preferredKey,
        ),
      }
    }),

  closeAllTabs: () =>
    void change((state) => {
      const closing = state.tabs.filter((tab) => !tab.pinned).map((tab) => tab.key)
      if (closing.length === 0) return state
      const tabs = state.tabs.filter((tab) => tab.pinned)
      return {
        tabs,
        recentlyClosed: rememberClosedTabs(state, new Set(closing)),
        ...reconcilePaneTree(
          state.rootPane,
          tabs.map((tab) => tab.key),
          state.activePaneId,
          state.activeTabKey,
        ),
      }
    }),

  setTabPinned: (tabKey, pinned) =>
    set((state) => {
      const tab = state.tabs.find((candidate) => candidate.key === tabKey)
      if (!tab || Boolean(tab.pinned) === pinned) return {}
      const changed: Tab = { ...tab, pinned: true }
      if (!pinned) delete changed.pinned
      // It goes to the border between the pinned tabs and the others, from either side.
      const others = state.tabs.filter((candidate) => candidate.key !== tabKey)
      const at = others.filter((candidate) => candidate.pinned).length
      const tabs = [...others.slice(0, at), changed, ...others.slice(at)]
      const order = new Map(tabs.map((candidate, index) => [candidate.key, index]))
      const leaf = findPaneLeafByTabKey(state.rootPane, tabKey)
      if (!leaf) return { tabs }
      return {
        tabs,
        rootPane: updatePaneLeaf(state.rootPane, leaf.id, (l) => {
          const keys = l.tabKeys.filter((key) => key !== tabKey)
          const isPinned = (key: string) => tabs[order.get(key) ?? -1]?.pinned
          keys.splice(keys.filter(isPinned).length, 0, tabKey)
          return { ...l, tabKeys: keys }
        }),
      }
    }),

  closeOtherTabsInPane: (paneId, keepTabKey) =>
    void change((state) => {
      const leaf = findPaneLeaf(state.rootPane, paneId)
      if (!leaf || !leaf.tabKeys.includes(keepTabKey)) return {}
      const pinned = new Set(state.tabs.filter((t) => t.pinned).map((t) => t.key))
      const toRemove = new Set(leaf.tabKeys.filter((k) => k !== keepTabKey && !pinned.has(k)))
      if (toRemove.size === 0) return {}
      const tabs = state.tabs.filter((t) => !toRemove.has(t.key))
      const rootPane = updatePaneLeaf(state.rootPane, paneId, (l) => ({
        ...l,
        tabKeys: l.tabKeys.filter((k) => !toRemove.has(k)),
        activeTabKey: keepTabKey,
      }))
      return {
        tabs,
        rootPane,
        recentlyClosed: rememberClosedTabs(state, toRemove),
        activePaneId: paneId,
        activeTabKey: keepTabKey,
      }
    }),

  closePane: (paneId) =>
    void change((state) => {
      const leaves = listPaneLeaves(state.rootPane)
      const leaf = findPaneLeaf(state.rootPane, paneId)
      if (!leaf) return {}
      const removeKeys = new Set(leaf.tabKeys)
      const recentlyClosed = rememberClosedTabs(state, removeKeys)
      if (leaves.length <= 1) {
        return {
          tabs: [],
          recentlyClosed,
          activeTabKey: "",
          rootPane: createInitialPaneLeaf([], "", DEFAULT_PANE_ID),
          activePaneId: DEFAULT_PANE_ID,
        }
      }
      const tabs = state.tabs.filter((t) => !removeKeys.has(t.key))
      const prunedRoot = removePaneLeaf(state.rootPane, paneId)
      const reconciled = reconcilePaneTree(
        prunedRoot,
        tabs.map((t) => t.key),
        state.activePaneId === paneId ? "" : state.activePaneId,
      )
      return {
        tabs,
        recentlyClosed,
        ...reconciled,
      }
    }),

  reopenClosedTab: (canRestore) => {
    let restored = false
    const reopened = change((state) => {
      if (state.recentlyClosed.length === 0) return state
      const recentlyClosed = [...state.recentlyClosed]
      while (
        recentlyClosed.length > 0 &&
        !canRestore(recentlyClosed[recentlyClosed.length - 1].tab)
      ) {
        recentlyClosed.pop()
      }
      const entry = recentlyClosed.pop()
      if (!entry) return { recentlyClosed }

      restored = true
      const existing = state.tabs.find((tab) => matchesTarget(tab, entry.tab))
      if (existing) {
        return {
          recentlyClosed,
          ...reconcilePaneTree(
            state.rootPane,
            state.tabs.map((tab) => tab.key),
            state.activePaneId,
            existing.key,
          ),
        }
      }

      const originalPane = findPaneLeaf(state.rootPane, entry.paneId)
      const pane =
        originalPane ??
        findPaneLeaf(state.rootPane, state.activePaneId) ??
        listPaneLeaves(state.rootPane)[0]
      const tab = { ...entry.tab, key: newTabKey() }
      const tabKeys = [...pane.tabKeys]
      tabKeys.splice(originalPane ? entry.index : tabKeys.length, 0, tab.key)
      return {
        recentlyClosed,
        tabs: placeTabLike([...state.tabs, tab], tab.key, tabKeys),
        activePaneId: pane.id,
        activeTabKey: tab.key,
        rootPane: updatePaneLeaf(state.rootPane, pane.id, (leaf) => ({
          ...leaf,
          tabKeys,
          activeTabKey: tab.key,
        })),
      }
    })
    return reopened && restored
  },

  setSplitRatio: (splitId, ratio) =>
    set((state) => ({
      rootPane: updateSplitRatio(state.rootPane, splitId, ratio),
    })),

  unsplitAll: () =>
    void change((state) => {
      const allKeys = state.tabs.map((t) => t.key)
      const rootPane = createInitialPaneLeaf(allKeys, state.activeTabKey, DEFAULT_PANE_ID)
      return {
        rootPane,
        activePaneId: DEFAULT_PANE_ID,
      }
    }),
})

/**
 * Holds the open tabs, the active tab, and the recursive split-pane layout tree.
 * Setters accept a value or an updater fn, mirroring React's setState so existing
 * call sites work unchanged while the state lives outside the Workspace component.
 */
export const useTabsStore = create<TabsStore>(keepingUnwrittenText(createTabs))

useVaultStore.subscribe((state, previous) => {
  if (state.vault !== previous.vault && useTabsStore.getState().recentlyClosed.length > 0) {
    useTabsStore.setState({ recentlyClosed: [] })
  }
})

// Ensure direct `useTabsStore.setState({ tabs, activeTabKey })` calls in tests
// and legacy helpers keep `rootPane` reconciled automatically.
const rawSetState = useTabsStore.setState.bind(useTabsStore)
useTabsStore.setState = ((updater, replace) => {
  rawSetState((current) => {
    const patch = typeof updater === "function" ? updater(current) : updater
    const merged = replace ? (patch as TabsStore) : { ...current, ...patch }
    const hasExplicitRootPane = patch !== null && typeof patch === "object" && "rootPane" in patch
    const touchesTabsOrActive =
      patch !== null && typeof patch === "object" && ("tabs" in patch || "activeTabKey" in patch)
    if (!hasExplicitRootPane && touchesTabsOrActive) {
      const resetTree =
        "tabs" in patch &&
        (!("activePaneId" in patch) || merged.tabs.length === 0) &&
        listPaneLeaves(current.rootPane).length > 1 &&
        merged.tabs.length <= 1
      const baseRoot = resetTree
        ? createInitialPaneLeaf([], "", DEFAULT_PANE_ID)
        : (merged.rootPane ?? createInitialPaneLeaf([], "", DEFAULT_PANE_ID))
      const reconciled = reconcilePaneTree(
        baseRoot,
        merged.tabs.map((t) => t.key),
        merged.activePaneId ?? DEFAULT_PANE_ID,
        merged.activeTabKey,
      )
      return {
        ...merged,
        ...reconciled,
      }
    }
    return merged
  }, true)
}) as typeof useTabsStore.setState
