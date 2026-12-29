import { create } from "zustand"

/**
 * The sections of the file panel's list, in the order they can be arranged. The workshop is not
 * one of them; layouts stored while it was are read with it left out.
 */
export type PanelSectionId = "favorites" | "files"

export const DEFAULT_SECTION_ORDER: readonly PanelSectionId[] = ["favorites", "files"]

const LAYOUT_STORAGE_KEY = "amby:files-panel-layout"

/**
 * What the file panel shows: the tree of sections, the bookmarks alone, or a plugin-contributed
 * alternate view (e.g. `"workshop"`).
 */
type FilesPanelView = "tree" | "favorites" | (string & {})

interface StoredLayout {
  order: PanelSectionId[]
  hidden: PanelSectionId[]
  createButton: boolean
  /** The workspace at the foot of a file panel docked on the right; unset until it is chosen. */
  workspace?: boolean
  view: FilesPanelView
}

function isSectionId(value: unknown): value is PanelSectionId {
  return typeof value === "string" && (DEFAULT_SECTION_ORDER as readonly string[]).includes(value)
}

/** Every section once: the known ones in the stored order, a missing one where it stands by default. */
export function normalizeSectionOrder(order: readonly unknown[]): PanelSectionId[] {
  const result = [...new Set(order.filter(isSectionId))]
  DEFAULT_SECTION_ORDER.forEach((id, index) => {
    if (!result.includes(id)) result.splice(Math.min(index, result.length), 0, id)
  })
  return result
}

function readLayout(): StoredLayout {
  const fallback: StoredLayout = {
    order: [...DEFAULT_SECTION_ORDER],
    hidden: [],
    createButton: true,
    view: "tree",
  }
  try {
    const raw = localStorage.getItem(LAYOUT_STORAGE_KEY)
    if (!raw) return fallback
    const parsed = JSON.parse(raw) as Partial<Record<keyof StoredLayout, unknown>>
    return {
      order: normalizeSectionOrder(Array.isArray(parsed.order) ? parsed.order : []),
      hidden: Array.isArray(parsed.hidden) ? [...new Set(parsed.hidden.filter(isSectionId))] : [],
      createButton: parsed.createButton !== false,
      workspace: typeof parsed.workspace === "boolean" ? parsed.workspace : undefined,
      view: typeof parsed.view === "string" && parsed.view.trim().length > 0 ? parsed.view : "tree",
    }
  } catch {
    return fallback
  }
}

function writeLayout(layout: StoredLayout) {
  try {
    localStorage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(layout))
  } catch {
    // The arrangement is a convenience of this device only.
  }
}

/**
 * Puts `visible` (the sections shown, in their new order) into the slots the shown sections take
 * in `order`, so a hidden or absent section keeps its place among the others.
 */
export function withVisibleOrder(
  order: readonly PanelSectionId[],
  visible: readonly PanelSectionId[],
): PanelSectionId[] {
  const queue = [...visible]
  return order.map((id) => (visible.includes(id) ? (queue.shift() ?? id) : id))
}

/** `visible` with `id` moved by `delta` places, or `null` when it cannot move that way. */
export function moveInList(
  visible: readonly PanelSectionId[],
  id: PanelSectionId,
  delta: number,
): PanelSectionId[] | null {
  const from = visible.indexOf(id)
  const to = from + delta
  if (from < 0 || to < 0 || to >= visible.length) return null
  const next = [...visible]
  next.splice(from, 1)
  next.splice(to, 0, id)
  return next
}

type GlobalCreateKind =
  "dialog" | "note" | "template" | "daily" | "folder" | "canvas" | "sketch" | "database"

interface PanelSectionsState extends StoredLayout {
  /** Whether the file panel shows its settings in place of the tree (session state). */
  settingsOpen: boolean
  setSettingsOpen: (open: boolean) => void
  /** Stores a new order of the sections shown now. */
  setVisibleOrder: (visible: readonly PanelSectionId[]) => void
  resetOrder: () => void
  setHidden: (id: PanelSectionId, hidden: boolean) => void
  setCreateButton: (shown: boolean) => void
  setWorkspace: (shown: boolean) => void
  /** Shows `view`, or the tree when `view` is the one shown now; leaves the settings. */
  toggleView: (view: Exclude<FilesPanelView, "tree">) => void
  /**
   * "Create" was pressed in the window's header (left-click opens the modal, right-click menu picks
   * a specific item kind); `GlobalCreateDialogs` consumes and clears it. Session state.
   */
  createRequest: GlobalCreateKind | null
  requestCreate: (kind?: GlobalCreateKind) => void
  takeCreateRequest: () => GlobalCreateKind | null
  /** How many file panels are mounted now: with none, the header opens the left panel first. */
  filesPanelsMounted: number
  setFilesPanelMounted: (mounted: boolean) => void
  /** Shows a specific view in the file panel (leaves settings). */
  showView: (view: Exclude<FilesPanelView, "tree">) => void
  /** Convenience alias kept for callers switching to the `"workshop"` view. */
  revealWorkshop: () => void
  /** The tree was asked for: any other view gives way to it. */
  showTree: () => void
}

export const usePanelSectionsStore = create<PanelSectionsState>((set, get) => {
  const persist = (patch: Partial<StoredLayout>) => {
    const { order, hidden, createButton, workspace, view } = { ...get(), ...patch }
    writeLayout({ order, hidden, createButton, workspace, view })
    set(patch)
  }
  return {
    ...readLayout(),
    settingsOpen: false,
    setSettingsOpen: (settingsOpen) => set({ settingsOpen }),
    createRequest: null,
    requestCreate: (kind = "dialog") => set({ createRequest: kind }),
    takeCreateRequest: () => {
      const kind = get().createRequest
      if (!kind) return null
      set({ createRequest: null })
      return kind
    },
    filesPanelsMounted: 0,
    setFilesPanelMounted: (mounted) =>
      set((state) => ({
        filesPanelsMounted: Math.max(0, state.filesPanelsMounted + (mounted ? 1 : -1)),
      })),
    setVisibleOrder: (visible) => persist({ order: withVisibleOrder(get().order, visible) }),
    resetOrder: () => persist({ order: [...DEFAULT_SECTION_ORDER] }),
    setHidden: (id, hidden) => {
      const current = get().hidden
      if (current.includes(id) === hidden) return
      persist({ hidden: hidden ? [...current, id] : current.filter((entry) => entry !== id) })
    },
    setCreateButton: (createButton) => persist({ createButton }),
    setWorkspace: (workspace) => persist({ workspace }),
    toggleView: (view) => {
      set({ settingsOpen: false })
      persist({ view: get().view === view ? "tree" : view })
    },
    showView: (view) => {
      set({ settingsOpen: false })
      persist({ view })
    },
    revealWorkshop: () => {
      set({ settingsOpen: false })
      persist({ view: "workshop" })
    },
    showTree: () => {
      if (get().view === "tree") return
      persist({ view: "tree" })
    },
  }
})

// Other windows using the same profile follow this layout through storage events.
if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.key !== LAYOUT_STORAGE_KEY) return
    const { order, hidden, createButton, workspace, view } = readLayout()
    usePanelSectionsStore.setState({ order, hidden, createButton, workspace, view })
  })
}
