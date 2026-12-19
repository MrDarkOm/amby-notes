// @vitest-environment happy-dom
import { act, cleanup, render, waitFor } from "@testing-library/react"
import { AnimatePresence } from "motion/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import "@/lib/i18n"
import type { HeaderTab } from "../header-tabs"
import type { TreeItem } from "../sidebar-tree"
import { MobileFilesStart } from "./mobile-files-start"
import { MobileSearchScreen } from "./mobile-search-screen"
import { TabStrip } from "./tab-strip"

afterEach(cleanup)

const items: TreeItem[] = [{ id: "n", name: "Note", path: "/v/Note.md", type: "file" }]
const tab = (key: string): HeaderTab => ({ key, title: key }) as HeaderTab

function Search({ open }: { open: boolean }) {
  return (
    <AnimatePresence>
      {open ? (
        <MobileSearchScreen
          key="s"
          items={items}
          vault="/v"
          searchNotes={vi.fn().mockResolvedValue([])}
          onSelect={vi.fn()}
          onClose={vi.fn()}
        />
      ) : null}
    </AnimatePresence>
  )
}

describe("mobile motion", () => {
  it("search screen enters transparent and keeps its place while it leaves", async () => {
    const { container, rerender } = render(<Search open />)
    const screen = container.querySelector<HTMLElement>("[data-mobile-search]")!
    expect(Number(screen.style.opacity)).toBeLessThan(0.1)
    rerender(<Search open={false} />)
    // The exit animation is running: the screen is still mounted and no longer takes taps.
    expect(container.querySelector("[data-mobile-search]")).not.toBeNull()
    expect(container.querySelector<HTMLElement>("[data-mobile-search]")?.style.pointerEvents).toBe(
      "none",
    )
    await waitFor(() => expect(container.querySelector("[data-mobile-search]")).toBeNull())
  })

  it("files start screen fades and rises in", () => {
    const { container } = render(<MobileFilesStart items={items} onOpen={vi.fn()} />)
    const start = container.querySelector<HTMLElement>("[data-mobile-start]")!
    expect(Number(start.style.opacity)).toBeLessThan(0.1)
    expect(start.style.transform).toContain("translateY(6px)")
  })

  it("the tab strip appears at two tabs and leaves with an exit animation", async () => {
    const props = {
      activeTabKey: "a",
      onTabChange: vi.fn(),
      onTabClose: vi.fn(),
      onCloseOtherTabs: vi.fn(),
    }
    const { container, rerender } = render(<TabStrip {...props} tabs={[tab("a")]} />)
    expect(container.querySelector("[data-mobile-tab-strip]")).toBeNull()
    rerender(<TabStrip {...props} tabs={[tab("a"), tab("b")]} />)
    const strip = container.querySelector<HTMLElement>("[data-mobile-tab-strip]")!
    expect(Number(strip.style.opacity)).toBeLessThan(0.1)
    rerender(<TabStrip {...props} tabs={[tab("a")]} />)
    expect(container.querySelector("[data-mobile-tab-strip]")).not.toBeNull()
    await act(async () => {})
    await waitFor(() => expect(container.querySelector("[data-mobile-tab-strip]")).toBeNull())
  })
})
