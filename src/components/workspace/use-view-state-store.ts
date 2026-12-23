import { create } from "zustand"
import { errorType, logger } from "@/lib/logger"
import { loadIconsFavorites, setVaultFavorite, setVaultIcon } from "@/lib/storage"
import { useAppNoticesStore } from "./notices/use-app-notices-store"
import { useVaultStore } from "./use-vault-store"
import type { DocumentViewMode } from "./document-editor"
import type { ContentWidth } from "./app-config"
import type { NoteLayers } from "@/lib/storage"
import type { TreeItem } from "./sidebar-tree"
import type { EditorLayer } from "./editor/use-document-view-mode"
import {
  MAX_VIEW_POSITIONS,
  sanitizeViewPositions,
  type ViewPosition,
} from "./editor/view-position"

export type { EditorLayer }
export type NestedNotesPlacement = "top" | "bottom" | "hidden"

export function getLayerViewMode(
  viewModes: Record<string, DocumentViewMode>,
  docId: string,
  layer: EditorLayer,
  defaultMode: DocumentViewMode = "live",
): DocumentViewMode {
  if (layer === "editor") {
    return viewModes[`${docId}:editor`] ?? viewModes[docId] ?? defaultMode
  }
  return viewModes[`${docId}:${layer}`] ?? defaultMode
}

export function isLayerLocked(
  lockedFileIds: Set<string>,
  viewModes: Record<string, DocumentViewMode>,
  docId: string,
  layer: EditorLayer,
): boolean {
  const mode = getLayerViewMode(viewModes, docId, layer)
  if (mode === "read") return true
  if (layer === "editor") {
    return lockedFileIds.has(`${docId}:editor`) || lockedFileIds.has(docId)
  }
  return lockedFileIds.has(`${docId}:${layer}`)
}

interface ViewStateStore {
  /** Collapsed folders and note bundles in the vault tree. */
  closedTreeIds: Set<string>
  toggleTreeItem: (id: string) => void
  expandTreeItem: (id: string) => void
  expandTreeItems: (ids: string[]) => void
  setTreeExpanded: (items: TreeItem[], expanded: boolean) => void
  /** File ids the user has starred. */
  favorites: Set<string>
  /** Per-file editor view-mode override (source / editor / split). */
  viewModes: Record<string, DocumentViewMode>
  /** Per-page content width overrides; keys are note ids or database ids. */
  contentWidths: Record<string, ContentWidth>
  /** Custom labels for the title column on database pages. */
  databaseTitleLabels: Record<string, string>
  nestedNotesPlacements: Record<string, NestedNotesPlacement>
  /** File ids the user has locked (read-only). */
  lockedFileIds: Set<string>
  /** Per-file emoji/icon overrides chosen by the user. */
  iconOverrides: Record<string, string>
  /** Currently active layer per open document (defaults to "editor"). */
  activeLayers: Record<string, EditorLayer>
  /** Per-file primary/default layer chosen by the user (opened by default). */
  primaryLayers: Record<string, EditorLayer>
  /** Cached layer presence for open documents (canvas / sketch / database). */
  linkedLayersByDoc: Record<string, NoteLayers>
  /** Scroll offset and caret per note on the phone; kept for the most recent notes only. */
  viewPositions: Record<string, ViewPosition>

  // ── Atomic setters ──────────────────────────────────────────────────────────

  toggleFavorite: (id: string) => void
  setIcon: (id: string, icon: string) => void
  setViewMode: (id: string, mode: DocumentViewMode) => void
  setContentWidth: (id: string, width: ContentWidth) => void
  setDatabaseTitleLabel: (id: string, label: string) => void
  setNestedNotesPlacement: (id: string, placement: NestedNotesPlacement) => void
  toggleLock: (id: string) => void
  setActiveLayer: (id: string, layer: EditorLayer) => void
  setPrimaryLayer: (id: string, layer: EditorLayer) => void
  setLinkedLayers: (id: string, layers: NoteLayers) => void
  setViewPosition: (id: string, patch: ViewPosition) => void

  // ── Bulk operations ─────────────────────────────────────────────────────────

  /**
   * Prune device-local view preferences after a filesystem mutation and remap
   * collapsed tree IDs that use paths (folders and web notes).
   */
  applyMutation: (deletedIds: string[], remapPath?: (path: string) => string) => void

  /**
   * Restore the device-local view state from a session. Called by `loadVault`
   * after `applySessionRemap` has already filtered + remapped the persisted ids.
   */
  hydrateFromSession: (data: {
    viewModes: Record<string, string>
    primaryLayers?: Record<string, string>
    contentWidths?: Record<string, string>
    databaseTitleLabels?: Record<string, string>
    nestedNotesPlacements?: Record<string, string>
    lockedFileIds: string[]
    closedTreeIds?: string[]
    viewPositions?: unknown
  }) => void
}

/**
 * Per-document view state that would otherwise live as five separate useState
 * calls in the Workspace component. Mirrors the shape of use-doc-store so that
 * `applyMutationResult` can fan out to both stores with the same deletedIds.
 */
function createViewStateStore() {
  return create<ViewStateStore>((set, get) => ({
    closedTreeIds: new Set(),
    toggleTreeItem: (id) =>
      set((s) => {
        const closedTreeIds = new Set(s.closedTreeIds)
        if (closedTreeIds.has(id)) closedTreeIds.delete(id)
        else closedTreeIds.add(id)
        return { closedTreeIds }
      }),
    expandTreeItem: (id) =>
      set((s) => {
        if (!s.closedTreeIds.has(id)) return s
        const closedTreeIds = new Set(s.closedTreeIds)
        closedTreeIds.delete(id)
        return { closedTreeIds }
      }),
    expandTreeItems: (ids) =>
      set((s) => {
        if (!ids.some((id) => s.closedTreeIds.has(id))) return s
        const closedTreeIds = new Set(s.closedTreeIds)
        for (const id of ids) closedTreeIds.delete(id)
        return { closedTreeIds }
      }),
    setTreeExpanded: (items, expanded) =>
      set(() => {
        const closedTreeIds = new Set<string>()
        function collect(list: TreeItem[]) {
          for (const item of list) {
            if (item.type === "folder" || item.children?.length) closedTreeIds.add(item.id)
            if (item.children) collect(item.children)
          }
        }
        if (!expanded) collect(items)
        return { closedTreeIds }
      }),
    favorites: new Set(),
    viewModes: {},
    contentWidths: {},
    databaseTitleLabels: {},
    nestedNotesPlacements: {},
    lockedFileIds: new Set(),
    iconOverrides: {},
    activeLayers: {},
    primaryLayers: {},
    linkedLayersByDoc: {},
    viewPositions: {},

    toggleFavorite: (id) => {
      const favorites = new Set(get().favorites)
      const favorited = !favorites.delete(id)
      if (favorited) favorites.add(id)
      set({ favorites })
      logger.info("file.toggle_favorite", { fileId: id, favorited })
      persistMetadata("favorites", (generation) => setVaultFavorite(id, favorited, generation))
    },

    setIcon: (id, icon) => {
      logger.info("file.set_icon", { fileId: id })
      set((state) => ({ iconOverrides: { ...state.iconOverrides, [id]: icon } }))
      persistMetadata("icons", (generation) => setVaultIcon(id, icon, generation))
    },

    setViewMode: (id, mode) => {
      logger.info("editor.view_mode", { fileId: id, mode })
      return set((s) => ({ viewModes: { ...s.viewModes, [id]: mode } }))
    },

    setContentWidth: (id, width) =>
      set((s) => ({ contentWidths: { ...(s.contentWidths ?? {}), [id]: width } })),

    setDatabaseTitleLabel: (id, label) =>
      set((s) => ({
        databaseTitleLabels: { ...(s.databaseTitleLabels ?? {}), [id]: label },
      })),

    setNestedNotesPlacement: (id, placement) =>
      set((s) => ({
        nestedNotesPlacements: { ...s.nestedNotesPlacements, [id]: placement },
      })),

    toggleLock: (id) =>
      set((s) => {
        const next = new Set(s.lockedFileIds)
        const locked = !next.has(id)
        if (next.has(id)) next.delete(id)
        else next.add(id)
        logger.info("editor.toggle_lock", { fileId: id, locked })
        return { lockedFileIds: next }
      }),

    setActiveLayer: (id, layer) => {
      logger.info("layer.switch", { fileId: id, layer })
      return set((s) => ({ activeLayers: { ...s.activeLayers, [id]: layer } }))
    },

    setPrimaryLayer: (id, layer) => {
      logger.info("layer.set_primary", { fileId: id, layer })
      return set((s) => ({ primaryLayers: { ...s.primaryLayers, [id]: layer } }))
    },

    setLinkedLayers: (id, layers) =>
      set((s) => ({ linkedLayersByDoc: { ...s.linkedLayersByDoc, [id]: layers } })),

    setViewPosition: (id, patch) => {
      if (patch.scrollTop === undefined && !patch.selection) return
      set((s) => {
        const { [id]: current, ...others } = s.viewPositions ?? {}
        const next = { ...others, [id]: { ...current, ...patch } }
        const keys = Object.keys(next)
        for (const key of keys.slice(0, Math.max(0, keys.length - MAX_VIEW_POSITIONS))) {
          delete next[key]
        }
        return { viewPositions: next }
      })
    },

    applyMutation: (deletedIds, remapPath = (path) => path) => {
      // Rust already rewrote moved folder keys; reread them instead of waiting for the watcher,
      // whose event for the app's own sidecar write is not guaranteed.
      void refreshIconsFavorites()
      set((s) => {
        const deleted = new Set(deletedIds)
        const isDeleted = (id: string) => {
          if (deleted.has(id)) return true
          const colonIdx = id.indexOf(":")
          if (colonIdx > 0 && deleted.has(id.slice(0, colonIdx))) return true
          return false
        }

        const closedTreeIds = new Set<string>()
        for (const id of s.closedTreeIds) {
          if (deleted.has(id)) continue
          closedTreeIds.add(
            id.startsWith("folder:") ? `folder:${remapPath(id.slice(7))}` : remapPath(id),
          )
        }

        const lockedFileIds = new Set<string>()
        for (const id of s.lockedFileIds) if (!isDeleted(id)) lockedFileIds.add(id)

        const activeLayers: Record<string, EditorLayer> = {}
        for (const [id, layer] of Object.entries(s.activeLayers))
          if (!isDeleted(id)) activeLayers[id] = layer

        const primaryLayers: Record<string, EditorLayer> = {}
        for (const [id, layer] of Object.entries(s.primaryLayers))
          if (!isDeleted(id)) primaryLayers[id] = layer

        const viewModes: Record<string, DocumentViewMode> = {}
        for (const [id, mode] of Object.entries(s.viewModes))
          if (!isDeleted(id)) viewModes[id] = mode

        const contentWidths: Record<string, ContentWidth> = {}
        for (const [id, width] of Object.entries(s.contentWidths ?? {}))
          if (!deleted.has(id)) contentWidths[id] = width

        const databaseTitleLabels: Record<string, string> = {}
        for (const [id, label] of Object.entries(s.databaseTitleLabels ?? {}))
          if (!deleted.has(id) && !(id.startsWith("database:") && deleted.has(id.slice(9)))) {
            databaseTitleLabels[id] = label
          }

        const nestedNotesPlacements: Record<string, NestedNotesPlacement> = {}
        for (const [id, placement] of Object.entries(s.nestedNotesPlacements))
          if (!deleted.has(id)) nestedNotesPlacements[id] = placement

        const viewPositions: Record<string, ViewPosition> = {}
        for (const [id, position] of Object.entries(s.viewPositions ?? {}))
          if (!isDeleted(id)) viewPositions[id] = position

        return {
          closedTreeIds,
          viewPositions,
          lockedFileIds,
          activeLayers,
          primaryLayers,
          viewModes,
          contentWidths,
          databaseTitleLabels,
          nestedNotesPlacements,
        }
      })
    },

    hydrateFromSession: ({
      viewModes,
      primaryLayers = {},
      contentWidths = {},
      databaseTitleLabels = {},
      nestedNotesPlacements = {},
      lockedFileIds,
      closedTreeIds = [],
      viewPositions = {},
    }: {
      viewModes: Record<string, string>
      primaryLayers?: Record<string, string>
      contentWidths?: Record<string, string>
      databaseTitleLabels?: Record<string, string>
      nestedNotesPlacements?: Record<string, string>
      lockedFileIds: string[]
      closedTreeIds?: string[]
      viewPositions?: unknown
    }) =>
      set((state) => ({
        viewPositions: sanitizeViewPositions(viewPositions),
        closedTreeIds: new Set(closedTreeIds),
        viewModes: viewModes as Record<string, DocumentViewMode>,
        // The tree is rebuilt for a new map, so one that says the same is not taken.
        primaryLayers: keepIfSame(
          state.primaryLayers,
          Object.fromEntries(
            Object.entries(primaryLayers).filter((entry): entry is [string, EditorLayer] =>
              ["editor", "canvas", "sketch", "database"].includes(entry[1]),
            ),
          ),
        ),
        contentWidths: Object.fromEntries(
          Object.entries(contentWidths).filter((entry): entry is [string, ContentWidth] =>
            ["normal", "wide", "full"].includes(entry[1]),
          ),
        ),
        databaseTitleLabels: Object.fromEntries(
          Object.entries(databaseTitleLabels).filter(
            (entry): entry is [string, string] =>
              typeof entry[1] === "string" && entry[1].trim().length > 0,
          ),
        ),
        nestedNotesPlacements: Object.fromEntries(
          Object.entries(nestedNotesPlacements).filter(
            (entry): entry is [string, NestedNotesPlacement] =>
              ["top", "bottom", "hidden"].includes(entry[1]),
          ),
        ),
        lockedFileIds: new Set(lockedFileIds),
        // activeLayers and linkedLayersByDoc are not persisted — start fresh.
        activeLayers: {},
        linkedLayersByDoc: {},
      })),
  }))
}

type ViewStateHook = ReturnType<typeof createViewStateStore>
const viewStateGlobal = globalThis as typeof globalThis & {
  __ambyViewStateStore?: ViewStateHook
}

// Vite can reload this module while the desktop app stays open. Keep the same
// store instance so file emojis and other session state do not blink away or
// get persisted as an empty map during development HMR.
export const useViewStateStore = viewStateGlobal.__ambyViewStateStore ?? createViewStateStore()
if (import.meta.env.DEV) {
  // Keep a running desktop session compatible with stores created before a
  // newly added action was introduced. Vite preserves the global store during
  // HMR, so the old object may otherwise expose the field as undefined until
  // the application is restarted.
  const current = useViewStateStore.getState()
  if (typeof current.setContentWidth !== "function") {
    useViewStateStore.setState({
      setContentWidth: (id, width) =>
        useViewStateStore.setState((state) => ({
          contentWidths: { ...(state.contentWidths ?? {}), [id]: width },
        })),
    })
  }
  if (typeof current.setDatabaseTitleLabel !== "function") {
    useViewStateStore.setState({
      setDatabaseTitleLabel: (id, label) =>
        useViewStateStore.setState((state) => ({
          databaseTitleLabels: { ...(state.databaseTitleLabels ?? {}), [id]: label },
        })),
    })
  }
  if (typeof current.setPrimaryLayer !== "function") {
    useViewStateStore.setState({
      setPrimaryLayer: (id, layer) =>
        useViewStateStore.setState((state) => ({
          primaryLayers: { ...(state.primaryLayers ?? {}), [id]: layer },
        })),
    })
  }
  viewStateGlobal.__ambyViewStateStore = useViewStateStore
}

let metadataQueue = Promise.resolve()
let editRevision = 0

function queueMetadata(operation: () => Promise<void>): Promise<void> {
  const next = metadataQueue.then(operation)
  metadataQueue = next.catch((error) => {
    logger.error("icons_favorites.queue_failed", { errorType: errorType(error) })
  })
  return metadataQueue
}

export function flushIconsFavorites(): Promise<void> {
  return metadataQueue
}

function currentScope() {
  const { vault, backendGeneration } = useVaultStore.getState()
  if (!vault || backendGeneration === null) return null
  return {
    generation: backendGeneration,
    isCurrent: () => {
      const current = useVaultStore.getState()
      return current.vault === vault && current.backendGeneration === backendGeneration
    },
  }
}

function reportMetadataFailure(id: string, operation: "load" | "save", error: unknown) {
  logger.warn("icons_favorites.operation_failed", { operation, errorType: errorType(error) })
  useAppNoticesStore.getState().post({
    id,
    level: "warning",
    titleKey: "notices.app.workspaceMetadata.title",
    lineKey:
      operation === "load"
        ? "notices.app.workspaceMetadata.loadFailed"
        : "notices.app.workspaceMetadata.saveFailed",
  })
}

/** `current` when `next` holds the same entries, so that what is derived from the map is kept. */
function keepIfSame<Value>(
  current: Record<string, Value>,
  next: Record<string, Value>,
): Record<string, Value> {
  const keys = Object.keys(next)
  const same =
    keys.length === Object.keys(current).length &&
    keys.every((key) => key in current && current[key] === next[key])
  return same ? current : next
}

export function refreshIconsFavorites(): Promise<void> {
  const scope = currentScope()
  if (!scope) return Promise.resolve()
  const revision = editRevision
  const notice = "icons-favorites-load"
  return queueMetadata(async () => {
    if (!scope.isCurrent() || revision !== editRevision) return
    try {
      const data = await loadIconsFavorites(scope.generation)
      if (!scope.isCurrent() || revision !== editRevision) return
      const held = useViewStateStore.getState()
      const favorites = new Set(data.favorites)
      useViewStateStore.setState({
        iconOverrides: keepIfSame(held.iconOverrides, data.icons),
        // The same bookmarks in the same order, or the new ones.
        favorites:
          [...held.favorites].join("\n") === [...favorites].join("\n") ? held.favorites : favorites,
      })
      useAppNoticesStore.getState().dismiss(notice)
    } catch (error) {
      if (scope.isCurrent()) reportMetadataFailure(notice, "load", error)
    }
  })
}

function persistMetadata(
  file: "favorites" | "icons",
  write: (generation: number) => Promise<void>,
) {
  const scope = currentScope()
  if (!scope) return
  const revision = ++editRevision
  const notice = `${file}-save`
  void queueMetadata(async () => {
    if (!scope.isCurrent()) return
    try {
      await write(scope.generation)
      if (scope.isCurrent()) useAppNoticesStore.getState().dismiss(notice)
    } catch (error) {
      if (scope.isCurrent()) reportMetadataFailure(notice, "save", error)
    }
    // A native watcher reloads external changes. This also settles optimistic
    // edits when a write did not publish or when the browser has no watcher.
    if (scope.isCurrent() && revision === editRevision) void refreshIconsFavorites()
  })
}
