// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import "@/lib/i18n"
import type { HeaderTab } from "../header-tabs"
import { BottomIslands } from "./bottom-islands"
import { HeaderIslands } from "./header-islands"
import { useMobileChromeStore } from "./mobile-chrome-store"
import { TabStrip } from "./tab-strip"
import { useMobileShellStore } from "./use-mobile-shell-store"

describe("mobile shell islands", () => {
  beforeEach(() => {
    useMobileChromeStore.getState().reset()
    useMobileShellStore.getState().reset()
  })
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  describe("HeaderIslands", () => {
    it("always shows the Back button, disabled without history and clickable with history", () => {
      const onBack = vi.fn()
      const onForward = vi.fn()
      const { rerender, container } = render(
        <HeaderIslands
          title="Plan"
          crumbs={[]}
          canGoBack={false}
          canGoForward={false}
          onBack={onBack}
          onForward={onForward}
          onOpenCrumb={vi.fn()}
          syncState="synced"
          noticesCount={0}
          noticesLevel={null}
          onOpenNotices={vi.fn()}
          hidden={false}
        />,
      )
      expect(container.querySelector("[data-mobile-nav-island]")).not.toBeNull()
      const disabledBack = container.querySelector<HTMLButtonElement>("[data-mobile-action='back']")
      expect(disabledBack?.disabled).toBe(true)

      rerender(
        <HeaderIslands
          title="Plan"
          crumbs={[]}
          canGoBack={true}
          canGoForward={false}
          onBack={onBack}
          onForward={onForward}
          onOpenCrumb={vi.fn()}
          syncState="synced"
          noticesCount={0}
          noticesLevel={null}
          onOpenNotices={vi.fn()}
          hidden={false}
        />,
      )
      const backBtn = container.querySelector<HTMLButtonElement>("[data-mobile-action='back']")
      const fwdBtn = container.querySelector<HTMLButtonElement>("[data-mobile-action='forward']")
      expect(backBtn?.disabled).toBe(false)
      expect(fwdBtn).toBeNull()
      fireEvent.click(backBtn!)
      expect(onBack).toHaveBeenCalledTimes(1)
    })

    it("expands title island to scrollable breadcrumbs and opens folder/note crumbs", () => {
      const onOpenCrumb = vi.fn()
      const crumbs = [
        { label: "Projects", path: "dir-projects", kind: "folder" as const },
        { label: "Android", path: "dir-android", kind: "folder" as const },
        { label: "Plan", path: "note-plan", kind: "note" as const },
      ]
      const { container } = render(
        <HeaderIslands
          title="Plan"
          crumbs={crumbs}
          canGoBack={true}
          canGoForward={false}
          onBack={vi.fn()}
          onForward={vi.fn()}
          onOpenCrumb={onOpenCrumb}
          syncState="pending"
          noticesCount={2}
          noticesLevel="warning"
          onOpenNotices={vi.fn()}
          hidden={false}
        />,
      )

      const trigger = container.querySelector<HTMLButtonElement>(
        "[data-mobile-action='expand-path']",
      )
      expect(trigger).not.toBeNull()
      fireEvent.click(trigger!)
      expect(useMobileShellStore.getState().pathExpanded).toBe(true)

      const folderCrumb = screen.getByRole("button", { name: "Projects" })
      fireEvent.click(folderCrumb)
      expect(onOpenCrumb).toHaveBeenCalledWith(crumbs[0])
      expect(useMobileShellStore.getState().pathExpanded).toBe(false)

      // Expand again and tap note crumb
      const reTrigger = container.querySelector<HTMLButtonElement>(
        "[data-mobile-action='expand-path']",
      )
      expect(reTrigger).not.toBeNull()
      fireEvent.click(reTrigger!)
      const noteCrumb = screen.getByRole("button", { name: "Plan" })
      fireEvent.click(noteCrumb)
      expect(onOpenCrumb).toHaveBeenCalledWith(crumbs[2])
    })

    it("shows the sync/notifications dot when notices exist and opens notices sheet on click", () => {
      const onOpenNotices = vi.fn()
      const { container } = render(
        <HeaderIslands
          title="Plan"
          crumbs={[]}
          canGoBack={false}
          canGoForward={false}
          onBack={vi.fn()}
          onForward={vi.fn()}
          onOpenCrumb={vi.fn()}
          syncState="problem"
          noticesCount={3}
          noticesLevel="danger"
          onOpenNotices={onOpenNotices}
          hidden={false}
        />,
      )
      const btn = container.querySelector<HTMLButtonElement>("[data-mobile-action='open-notices']")
      expect(btn).not.toBeNull()
      expect(container.querySelector("[data-mobile-notif-dot='danger']")).not.toBeNull()
      fireEvent.click(btn!)
      expect(onOpenNotices).toHaveBeenCalledTimes(1)
    })
  })

  describe("TabStrip", () => {
    const sampleTabs: HeaderTab[] = [
      { key: "t1", fileId: "f1", title: "Plan" },
      { key: "t2", fileId: "f2", title: "Checklist" },
      { key: "t3", fileId: "f3", title: "Daily" },
    ]

    it("stays hidden when fewer than 2 tabs are open", () => {
      const { container } = render(
        <TabStrip
          tabs={[sampleTabs[0]]}
          activeTabKey="t1"
          onTabChange={vi.fn()}
          onTabClose={vi.fn()}
          onCloseOtherTabs={vi.fn()}
        />,
      )
      expect(container.querySelector("[data-mobile-tab-strip]")).toBeNull()
    })

    it("renders chips for 2+ tabs, switches on click, and opens Close / Close others on long-press", () => {
      vi.useFakeTimers()
      const onTabChange = vi.fn()
      const onTabClose = vi.fn()
      const onCloseOtherTabs = vi.fn()
      const { container } = render(
        <TabStrip
          tabs={sampleTabs}
          activeTabKey="t1"
          onTabChange={onTabChange}
          onTabClose={onTabClose}
          onCloseOtherTabs={onCloseOtherTabs}
        />,
      )
      expect(container.querySelector("[data-mobile-tab-strip]")).not.toBeNull()
      const chips = screen.getAllByRole("tab")
      expect(chips).toHaveLength(3)
      expect(chips[0].getAttribute("aria-selected")).toBe("true")

      fireEvent.click(chips[1])
      expect(onTabChange).toHaveBeenCalledWith("t2")

      // Long-press second chip
      fireEvent.pointerDown(chips[1], { clientX: 100, clientY: 80, button: 0 })
      act(() => {
        vi.advanceTimersByTime(500)
      })
      fireEvent.pointerUp(chips[1], { clientX: 100, clientY: 80 })

      const closeBtn = container.querySelector<HTMLButtonElement>(
        "[data-mobile-action='close-tab']",
      )
      const closeOthersBtn = container.querySelector<HTMLButtonElement>(
        "[data-mobile-action='close-other-tabs']",
      )
      expect(closeBtn).not.toBeNull()
      expect(closeOthersBtn).not.toBeNull()

      fireEvent.click(closeOthersBtn!)
      expect(onCloseOtherTabs).toHaveBeenCalledWith("t2")
    })
  })

  describe("BottomIslands", () => {
    it("renders one unified icon-only island with disabled Undo/Redo when unavailable and always-visible tab count", () => {
      const undo = vi.fn()
      const redo = vi.fn()
      useMobileChromeStore.getState().publish({
        canUndo: true,
        canRedo: false,
        undo,
        redo,
      })

      const { container, rerender } = render(
        <BottomIslands
          viewportWidth={390}
          isNoteScreen={true}
          tabCount={1}
          hidden={false}
          onOpenSearch={vi.fn()}
          onOpenCreate={vi.fn()}
          onOpenMenu={vi.fn()}
          onOpenTabs={vi.fn()}
        />,
      )
      expect(container.querySelector("[data-mobile-unified-island]")).not.toBeNull()
      const undoBtn = container.querySelector<HTMLButtonElement>("[data-mobile-action='undo']")
      const redoBtn = container.querySelector<HTMLButtonElement>("[data-mobile-action='redo']")
      const tabsBtn = container.querySelector<HTMLButtonElement>("[data-mobile-action='tabs']")
      expect(undoBtn?.disabled).toBe(false)
      expect(redoBtn?.disabled).toBe(true)
      expect(tabsBtn?.textContent).toContain("1")
      fireEvent.click(undoBtn!)
      expect(undo).toHaveBeenCalledTimes(1)

      rerender(
        <BottomIslands
          viewportWidth={390}
          isNoteScreen={false}
          tabCount={3}
          hidden={false}
          onOpenSearch={vi.fn()}
          onOpenCreate={vi.fn()}
          onOpenMenu={vi.fn()}
          onOpenTabs={vi.fn()}
        />,
      )
      expect(
        container.querySelector<HTMLButtonElement>("[data-mobile-action='undo']")?.disabled,
      ).toBe(true)
      expect(
        container.querySelector<HTMLButtonElement>("[data-mobile-action='redo']")?.disabled,
      ).toBe(true)
      expect(
        container.querySelector<HTMLButtonElement>("[data-mobile-action='tabs']")?.textContent,
      ).toContain("3")
    })
  })
})
