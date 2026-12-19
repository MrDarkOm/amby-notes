export interface BottomIslandsInput {
  viewportWidth: number
  isNoteScreen: boolean
  canUndo: boolean
  canRedo: boolean
  tabCount: number
}

export interface BottomIslandsLayout {
  isNarrow: boolean
  showUndo: boolean
  showRedo: boolean
  undoCount: 0 | 1 | 2
  showUndoIsland: boolean
  showTabsBubble: boolean
  showLabels: boolean
  centreWidth: number
  /** Horizontal offset of the "+" button centre from the viewport centre (always 0). */
  createOffsetFromCentre: number
}

const NARROW_MAX_WIDTH = 360
const EXPANDED_CENTRE_WIDTH = 226
const COMPACT_CENTRE_WIDTH = 148
const NORMAL_OUTER_INSET = 12
const NARROW_OUTER_INSET = 6
const NORMAL_COLUMN_GAP = 8
const NARROW_COLUMN_GAP = 6
const UNDO_ONE_WIDTH = 56
const UNDO_TWO_WIDTH = 98
const UNDO_TWO_NARROW_WIDTH = 94
const TABS_BUBBLE_WIDTH = 56

/**
 * Computes the adaptive bottom-islands layout so the centre island stays horizontally centred,
 * "+" remains at exact viewport centre, and Search/Menu labels drop symmetrically when side
 * islands need horizontal space.
 */
export function computeBottomIslandsLayout({
  viewportWidth,
  isNoteScreen,
  canUndo,
  canRedo,
  tabCount,
}: BottomIslandsInput): BottomIslandsLayout {
  const isNarrow = viewportWidth <= NARROW_MAX_WIDTH
  const showUndo = isNoteScreen && canUndo
  const showRedo = isNoteScreen && canRedo
  const undoCount = ((showUndo ? 1 : 0) + (showRedo ? 1 : 0)) as 0 | 1 | 2
  const showUndoIsland = undoCount > 0
  const showTabsBubble = tabCount >= 2

  const outerInset = isNarrow ? NARROW_OUTER_INSET : NORMAL_OUTER_INSET
  const columnGap = isNarrow ? NARROW_COLUMN_GAP : NORMAL_COLUMN_GAP
  const availablePerSideExpanded =
    (viewportWidth - outerInset * 2 - EXPANDED_CENTRE_WIDTH - columnGap * 2) / 2

  const undoWidth =
    undoCount === 0
      ? 0
      : undoCount === 1
        ? UNDO_ONE_WIDTH
        : isNarrow
          ? UNDO_TWO_NARROW_WIDTH
          : UNDO_TWO_WIDTH
  const tabsWidth = showTabsBubble ? TABS_BUBBLE_WIDTH : 0
  const requiredSideWidth = Math.max(undoWidth, tabsWidth)

  const showLabels = availablePerSideExpanded >= requiredSideWidth && availablePerSideExpanded >= 0

  return {
    isNarrow,
    showUndo,
    showRedo,
    undoCount,
    showUndoIsland,
    showTabsBubble,
    showLabels,
    centreWidth: showLabels ? EXPANDED_CENTRE_WIDTH : COMPACT_CENTRE_WIDTH,
    createOffsetFromCentre: 0,
  }
}
