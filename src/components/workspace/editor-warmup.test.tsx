// @vitest-environment happy-dom
import { act, cleanup, render } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { TreeItem } from "@/lib/storage"

const mocks = vi.hoisted(() => ({
  isMobileShell: vi.fn(() => false),
  preload: vi.fn((_layer: string) => Promise.resolve()),
  loadDatabase: vi.fn(() => Promise.resolve()),
  loadSettings: vi.fn(() => Promise.resolve()),
}))
const Editor = vi.hoisted(() => () => null)

vi.mock("@/lib/platform", () => ({ isMobileShell: mocks.isMobileShell }))
vi.mock("./orchestration/workspace-settings-overlay", () => ({
  preloadSettingsDialog: mocks.loadSettings,
}))
vi.mock("./orchestration/lazy-surfaces", () => ({ preloadDatabaseWorkspace: mocks.loadDatabase }))
vi.mock("@/lib/modules/host", () => ({
  moduleHost: {
    documentEditors: {
      preload: mocks.preload,
      getComponent: () => Editor,
      subscribe: () => () => {},
    },
  },
}))

import { EditorWarmup } from "./editor-warmup"

function item(type: TreeItem["type"], extra: Partial<TreeItem> = {}): TreeItem {
  return { id: type, path: `/v/${type}`, name: type, type, ...extra }
}

async function pass(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

describe("EditorWarmup", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    mocks.isMobileShell.mockReturnValue(false)
    mocks.preload.mockClear()
    mocks.loadDatabase.mockClear()
    mocks.loadSettings.mockClear()
  })
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it("loads nothing for a vault of notes only", async () => {
    render(<EditorWarmup items={[item("file")]} />)
    await pass(60_000)
    expect(mocks.preload).not.toHaveBeenCalled()
    expect(mocks.loadDatabase).not.toHaveBeenCalled()
  })

  it("loads what the vault holds, also deeper in the tree and in a page's layers", async () => {
    const folder = item("folder", {
      children: [item("file", { bundleMembers: [item("sketch")] }), item("database")],
    })
    render(<EditorWarmup items={[folder]} />)
    expect(mocks.preload).not.toHaveBeenCalled()
    await pass(60_000)
    expect(mocks.preload.mock.calls).toEqual([["sketch"]])
    expect(mocks.loadDatabase).toHaveBeenCalledTimes(1)
  })

  it("waits while the person is working", async () => {
    render(<EditorWarmup items={[item("canvas")]} />)
    for (let i = 0; i < 20; i++) {
      await pass(500)
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "a" }))
    }
    expect(mocks.preload).not.toHaveBeenCalled()
    await pass(10_000)
    expect(mocks.preload.mock.calls).toEqual([["canvas"]])
  })

  it("loads the settings window in every vault", async () => {
    render(<EditorWarmup items={[item("file")]} />)
    expect(mocks.loadSettings).not.toHaveBeenCalled()
    await pass(60_000)
    expect(mocks.loadSettings).toHaveBeenCalledTimes(1)
  })

  it("does nothing on a phone", async () => {
    mocks.isMobileShell.mockReturnValue(true)
    render(<EditorWarmup items={[item("sketch")]} />)
    await pass(60_000)
    expect(mocks.preload).not.toHaveBeenCalled()
  })
})
