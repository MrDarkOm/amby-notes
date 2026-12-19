import { describe, expect, it } from "vitest"
import { computeBottomIslandsLayout } from "./island-layout"

describe("computeBottomIslandsLayout", () => {
  it("keeps '+' centred on both 390px and 360px across undo and tab combinations", () => {
    for (const viewportWidth of [360, 390, 412]) {
      for (const isNoteScreen of [false, true]) {
        for (const canUndo of [false, true]) {
          for (const canRedo of [false, true]) {
            for (const tabCount of [0, 1, 2, 5]) {
              const layout = computeBottomIslandsLayout({
                viewportWidth,
                isNoteScreen,
                canUndo,
                canRedo,
                tabCount,
              })
              expect(layout.createOffsetFromCentre).toBe(0)
            }
          }
        }
      }
    }
  })

  it("shows labels at 390px with 0 or 1 undo button and drops labels when both undo and redo are visible", () => {
    const idle = computeBottomIslandsLayout({
      viewportWidth: 390,
      isNoteScreen: true,
      canUndo: false,
      canRedo: false,
      tabCount: 3,
    })
    expect(idle.isNarrow).toBe(false)
    expect(idle.showLabels).toBe(true)
    expect(idle.showTabsBubble).toBe(true)
    expect(idle.showUndoIsland).toBe(false)

    const oneUndo = computeBottomIslandsLayout({
      viewportWidth: 390,
      isNoteScreen: true,
      canUndo: true,
      canRedo: false,
      tabCount: 3,
    })
    expect(oneUndo.showLabels).toBe(true)
    expect(oneUndo.undoCount).toBe(1)
    expect(oneUndo.showUndoIsland).toBe(true)

    const bothUndoRedo = computeBottomIslandsLayout({
      viewportWidth: 390,
      isNoteScreen: true,
      canUndo: true,
      canRedo: true,
      tabCount: 3,
    })
    expect(bothUndoRedo.showLabels).toBe(false)
    expect(bothUndoRedo.undoCount).toBe(2)
  })

  it("drops labels at 360px as soon as either side island is shown", () => {
    const alone = computeBottomIslandsLayout({
      viewportWidth: 360,
      isNoteScreen: true,
      canUndo: false,
      canRedo: false,
      tabCount: 1,
    })
    expect(alone.isNarrow).toBe(true)
    expect(alone.showLabels).toBe(true)
    expect(alone.showTabsBubble).toBe(false)
    expect(alone.showUndoIsland).toBe(false)

    const withTabs = computeBottomIslandsLayout({
      viewportWidth: 360,
      isNoteScreen: true,
      canUndo: false,
      canRedo: false,
      tabCount: 2,
    })
    expect(withTabs.showTabsBubble).toBe(true)
    expect(withTabs.showLabels).toBe(false)

    const withUndo = computeBottomIslandsLayout({
      viewportWidth: 360,
      isNoteScreen: true,
      canUndo: true,
      canRedo: false,
      tabCount: 1,
    })
    expect(withUndo.showUndoIsland).toBe(true)
    expect(withUndo.showLabels).toBe(false)
  })

  it("shows the undo/redo island only on a note screen and only with actionable buttons", () => {
    const onFolder = computeBottomIslandsLayout({
      viewportWidth: 390,
      isNoteScreen: false,
      canUndo: true,
      canRedo: true,
      tabCount: 2,
    })
    expect(onFolder.showUndo).toBe(false)
    expect(onFolder.showRedo).toBe(false)
    expect(onFolder.undoCount).toBe(0)
    expect(onFolder.showUndoIsland).toBe(false)
    expect(onFolder.showLabels).toBe(true)
  })

  it("shows the tabs bubble only when at least 2 tabs are open", () => {
    expect(
      computeBottomIslandsLayout({
        viewportWidth: 390,
        isNoteScreen: true,
        canUndo: false,
        canRedo: false,
        tabCount: 0,
      }).showTabsBubble,
    ).toBe(false)
    expect(
      computeBottomIslandsLayout({
        viewportWidth: 390,
        isNoteScreen: true,
        canUndo: false,
        canRedo: false,
        tabCount: 1,
      }).showTabsBubble,
    ).toBe(false)
    expect(
      computeBottomIslandsLayout({
        viewportWidth: 390,
        isNoteScreen: true,
        canUndo: false,
        canRedo: false,
        tabCount: 2,
      }).showTabsBubble,
    ).toBe(true)
  })
})
