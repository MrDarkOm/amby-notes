// @vitest-environment happy-dom

import { mkdirSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import * as React from "react"
import { cleanup, fireEvent, render } from "@testing-library/react"
import { afterAll, afterEach, describe, expect, it, vi } from "vitest"

import type { LinkGraph, PanelRenderProps } from "./panel-registry"
import { LinksPanel } from "./panels/links-panel"
import { SidebarSearch } from "./sidebar-search"
import type { TreeItem } from "./sidebar-tree"
import { SidebarTree } from "./tree/sidebar-tree"
import { useLinkSuggestionSources } from "./orchestration/use-link-suggestion-sources"
import { suggestNotes } from "./tiptap/link-suggestions"
import { useLinkGraphStore } from "./use-link-graph-store"
import { useViewStateStore } from "./use-view-state-store"

const RUN_BENCH = process.env.AMBY_SCALE_BENCH === "1"
const BENCH_LABEL = process.env.AMBY_SCALE_BENCH_LABEL || "latest"
const WARMUPS = 2
const RUNS = 7
const VIEWPORT_ROWS = 30

const mockedVirtualizer = vi.hoisted(() => {
  const state = { count: 0 }
  const virtualizer = {
    getTotalSize: () => state.count * 29,
    getVirtualItems: () => {
      const visible = Math.min(state.count, 30)
      return Array.from({ length: visible }, (_, index) => ({
        key: index,
        index,
        start: index * 29,
      }))
    },
    measureElement: () => {},
    scrollToIndex: () => {},
  }
  return { state, virtualizer }
})

vi.mock("@tanstack/react-virtual", () => ({
  measureElement: () => 29,
  observeElementRect: () => undefined,
  useVirtualizer: (options: { count: number }) => {
    mockedVirtualizer.state.count = options.count
    return mockedVirtualizer.virtualizer
  },
}))

interface SyntheticVault {
  vault: string
  tree: TreeItem[]
  closedIds: Set<string>
  visibleSelectableIds: string[]
  graph: LinkGraph
  firstNoteId: string
}

function buildSyntheticVault(targetNotes: 10_000 | 100_000): SyntheticVault {
  const vault = `/bench/vault-${targetNotes}`
  const tree: TreeItem[] = []
  const closedIds = new Set<string>()
  const visibleSelectableIds: string[] = []
  const noteIds: string[] = []
  const noteLabels: string[] = []

  const topFolders = 10
  const midFolders = 10
  const leafFolders = targetNotes === 100_000 ? 10 : 1
  const notesPerLeaf = 100

  let noteCounter = 0

  for (let top = 0; top < topFolders; top++) {
    const isExpandedTop = top === topFolders - 1
    const topId = `folder-${top}`
    const topPath = `${vault}/${topId}`
    const topChildren: TreeItem[] = []
    if (!isExpandedTop) closedIds.add(topId)
    if (visibleSelectableIds.length < 20) visibleSelectableIds.push(topId)

    for (let mid = 0; mid < midFolders; mid++) {
      const isExpandedMid = isExpandedTop && mid === midFolders - 1
      const midId = `${topId}/sub-${mid}`
      const midPath = `${vault}/${midId}`
      const midChildren: TreeItem[] = []
      if (!isExpandedMid) closedIds.add(midId)
      if (isExpandedTop && visibleSelectableIds.length < 20) visibleSelectableIds.push(midId)

      if (leafFolders === 1) {
        for (let n = 0; n < notesPerLeaf; n++) {
          const num = String(noteCounter++).padStart(6, "0")
          const name = `Note-${num}.md`
          const id = `${midId}/${name}`
          const path = `${vault}/${id}`
          midChildren.push({ id, path, name, type: "file" })
          noteIds.push(id)
          noteLabels.push(`Note-${num}`)
          if (isExpandedMid && visibleSelectableIds.length < 20) {
            visibleSelectableIds.push(id)
          }
        }
      } else {
        for (let leaf = 0; leaf < leafFolders; leaf++) {
          const isExpandedLeaf = isExpandedMid && leaf === leafFolders - 1
          const leafId = `${midId}/leaf-${leaf}`
          const leafPath = `${vault}/${leafId}`
          const leafChildren: TreeItem[] = []
          if (!isExpandedLeaf) closedIds.add(leafId)
          if (isExpandedMid && visibleSelectableIds.length < 20) {
            visibleSelectableIds.push(leafId)
          }

          for (let n = 0; n < notesPerLeaf; n++) {
            const num = String(noteCounter++).padStart(6, "0")
            const name = `Note-${num}.md`
            const id = `${leafId}/${name}`
            const path = `${vault}/${id}`
            leafChildren.push({ id, path, name, type: "file" })
            noteIds.push(id)
            noteLabels.push(`Note-${num}`)
            if (isExpandedLeaf && visibleSelectableIds.length < 20) {
              visibleSelectableIds.push(id)
            }
          }

          midChildren.push({
            id: leafId,
            path: leafPath,
            name: `leaf-${leaf}`,
            type: "folder",
            children: leafChildren,
          })
        }
      }

      topChildren.push({
        id: midId,
        path: midPath,
        name: `sub-${mid}`,
        type: "folder",
        children: midChildren,
      })
    }

    tree.push({
      id: topId,
      path: topPath,
      name: `folder-${top}`,
      type: "folder",
      children: topChildren,
    })
  }

  const totalNotes = noteIds.length
  const nodes = noteIds.map((id, i) => ({ id, label: noteLabels[i] }))
  const edges = new Array<LinkGraph["edges"][number]>(totalNotes * 5)
  const offsets = [1, 7, 31, 127, 509]
  let edgeIdx = 0
  for (let i = 0; i < totalNotes; i++) {
    const source = noteIds[i]
    for (let k = 0; k < 5; k++) {
      const targetIdx = (i + offsets[k]) % totalNotes
      edges[edgeIdx++] = {
        source,
        target: noteIds[targetIdx],
        label: noteLabels[targetIdx],
      }
    }
  }

  return {
    vault,
    tree,
    closedIds,
    visibleSelectableIds,
    graph: { nodes, edges },
    firstNoteId: noteIds[0],
  }
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

function measure(fn: () => void): { medianMs: number; runsMs: number[] } {
  for (let i = 0; i < WARMUPS; i++) fn()
  const runsMs: number[] = []
  for (let i = 0; i < RUNS; i++) {
    const start = performance.now()
    fn()
    runsMs.push(Number((performance.now() - start).toFixed(3)))
  }
  return { medianMs: Number(median(runsMs).toFixed(3)), runsMs }
}

function TreeHarness({ items, initialId }: { items: TreeItem[]; initialId: string | null }) {
  const [selectedId, setSelectedId] = React.useState<string | null>(initialId)
  return <SidebarTree items={items} selectedId={selectedId} onSelect={setSelectedId} />
}

function SuggestionHarness({ vault, items }: { vault: string; items: TreeItem[] }) {
  useLinkSuggestionSources(vault, items)
  return null
}

function makePanelProps(currentDocId: string): PanelRenderProps {
  return {
    treeItems: [],
    selectedId: currentDocId,
    vault: "/bench/vault",
    onSelect: () => {},
    onOpenVault: () => {},
    currentDocId,
    onSelectLink: () => {},
  }
}

const results: Record<string, { medianMs: number; runsMs: number[] }> = {}

describe.skipIf(!RUN_BENCH)("P3-FE1 scale benchmarks", () => {
  afterEach(() => {
    cleanup()
    useViewStateStore.setState({ closedTreeIds: new Set() })
    useLinkGraphStore.getState().reset()
  })

  afterAll(() => {
    const outDir = resolve(process.cwd(), "target/audit-p1/fe-scale")
    mkdirSync(outDir, { recursive: true })
    writeFileSync(
      resolve(outDir, `${BENCH_LABEL}.json`),
      `${JSON.stringify({ label: BENCH_LABEL, warmups: WARMUPS, runs: RUNS, viewportRows: VIEWPORT_ROWS, results }, null, 2)}\n`,
      "utf8",
    )
  })

  for (const size of [10_000, 100_000] as const) {
    describe(`${size} notes`, () => {
      const fixture = buildSyntheticVault(size)

      it(`(a) SidebarTree render + 20 selection changes (${size})`, () => {
        const res = measure(() => {
          useViewStateStore.setState({ closedTreeIds: new Set(fixture.closedIds) })
          const { container, unmount } = render(
            <TreeHarness items={fixture.tree} initialId={fixture.visibleSelectableIds[0]} />,
          )
          for (let i = 0; i < 20; i++) {
            const targetId = fixture.visibleSelectableIds[i % fixture.visibleSelectableIds.length]
            const row = container.querySelector(`[data-tree-item-id="${targetId}"]`)
            if (row) fireEvent.click(row)
          }
          unmount()
        })
        results[`${size}_a_sidebar_tree`] = res
        expect(res.medianMs).toBeGreaterThanOrEqual(0)
      })

      it(`(b) LinksPanel 10-char filter typing with All-links closed (${size})`, () => {
        useLinkGraphStore.getState().setGraph(fixture.graph)
        const props = makePanelProps(fixture.firstNoteId)
        const chars = "Note-00001"
        const res = measure(() => {
          const { getByRole, unmount } = render(<LinksPanel {...props} />)
          const input = getByRole("textbox")
          let value = ""
          for (const ch of chars) {
            value += ch
            fireEvent.change(input, { target: { value } })
          }
          unmount()
        })
        results[`${size}_b_links_panel`] = res
        expect(res.medianMs).toBeGreaterThanOrEqual(0)
      })

      it(`(c) SidebarSearch / Quick Open 10 keystrokes (${size})`, () => {
        const searchNotes = vi.fn(async () => [])
        const chars = "Note-00042"
        const res = measure(() => {
          const { getByRole, unmount } = render(
            <SidebarSearch
              items={fixture.tree}
              vault={fixture.vault}
              onSelect={() => {}}
              searchNotes={searchNotes}
              onCreateNote={() => {}}
            />,
          )
          const input = getByRole("combobox")
          let value = ""
          for (const ch of chars) {
            value += ch
            fireEvent.change(input, { target: { value } })
          }
          unmount()
        })
        results[`${size}_c_sidebar_search`] = res
        expect(res.medianMs).toBeGreaterThanOrEqual(0)
      })

      it(`(d) 20 [[ link-suggestion triggers (${size})`, () => {
        const queries = [
          "Note-0001",
          "Note-0002",
          "Note-0003",
          "Note-0004",
          "Note-0005",
          "Note-0010",
          "Note-0020",
          "Note-0030",
          "Note-0040",
          "Note-0050",
          "sub-0",
          "folder-0",
          "Note-0100",
          "Note-0200",
          "Note-0300",
          "Note-0400",
          "Note-0500",
          "Note-0600",
          "Note-0700",
          "Note-0800",
        ]
        const { unmount } = render(<SuggestionHarness vault={fixture.vault} items={fixture.tree} />)
        const res = measure(() => {
          for (const q of queries) {
            suggestNotes(q)
          }
        })
        unmount()
        results[`${size}_d_link_suggestions`] = res
        expect(res.medianMs).toBeGreaterThanOrEqual(0)
      })
    })
  }
})
