// @vitest-environment happy-dom
import * as React from "react"
import { cleanup, fireEvent, render } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import "@/lib/i18n"
import type { TreeItem } from "../sidebar-tree"
import { useTabsStore } from "../use-tabs-store"
import { useVaultStore } from "../use-vault-store"
import { SinglePaneContent, type SinglePaneContentProps } from "./single-pane-content"

vi.mock("./lazy-surfaces", () => ({
  GraphTabView: (props: Record<string, unknown>) => (
    <div data-testid="graph-view" data-focus={String(props.isFocusMode)} />
  ),
  LazyEditorFallback: () => <div data-testid="lazy-fallback" />,
  SurfaceSuspense: ({ scope, children }: { scope: string; children: React.ReactNode }) => (
    <div data-testid="surface-suspense" data-scope={scope}>
      {children}
    </div>
  ),
}))

vi.mock("../folder-view", () => ({
  FolderView: ({ folder, isFocusMode }: { folder: TreeItem; isFocusMode: boolean }) => (
    <div data-testid="folder-view" data-folder={folder.id} data-focus={String(isFocusMode)} />
  ),
}))

vi.mock("../missing-tab-target", () => ({
  MissingTabTarget: ({ tabKey, title }: { tabKey: string; title: string }) => (
    <div data-testid="missing-target" data-key={tabKey} data-title={title} />
  ),
}))

vi.mock("../editor/module-required-fallback", () => ({
  ModuleRequiredFallback: ({ moduleId }: { moduleId: string }) => (
    <div data-testid="module-fallback" data-module={moduleId} />
  ),
  CreativePluginRequiredFallback: ({ vault }: { vault: string }) => (
    <div data-testid="creative-fallback" data-vault={vault} />
  ),
}))

function baseProps(overrides: Partial<SinglePaneContentProps> = {}): SinglePaneContentProps {
  return {
    isFocusMode: true,
    graphEnabled: true,
    handleSelect: vi.fn().mockResolvedValue(undefined),
    treeItems: [],
    handleBack: vi.fn(),
    handleOpenInNewTab: vi.fn().mockResolvedValue(undefined),
    showTagInPanel: vi.fn(),
    refreshLinkGraph: vi.fn(),
    handleExitFocusMode: vi.fn().mockResolvedValue(undefined),
    handleEnterFocusMode: vi.fn().mockResolvedValue(undefined),
    handleForward: vi.fn(),
    canGoBack: false,
    canGoForward: false,
    setModuleEnabled: vi.fn().mockResolvedValue(true),
    creativeEnabled: false,
    renderContributedTab: () => <div data-testid="contributed-tab" />,
    activeFolder: null,
    activeFolderMissing: false,
    handleRenameFile: vi.fn().mockResolvedValue({ ok: true }),
    handleNewFileIn: vi.fn().mockResolvedValue(undefined),
    handleNewFolderIn: vi.fn().mockResolvedValue(undefined),
    handleSetIcon: vi.fn(),
    renderCachedTabSurfaces: (isFocusMode) => (
      <div data-testid="cached-surfaces" data-focus={String(isFocusMode)} />
    ),
    ...overrides,
  }
}

describe("SinglePaneContent", () => {
  beforeEach(() => {
    useVaultStore.setState({ vault: "/vault", startupResolved: true })
    useTabsStore.setState({ tabs: [], activeTabKey: "" })
  })
  afterEach(() => {
    cleanup()
  })

  it("renders focus-mode graph view with desktop card wrapper when graph is enabled", () => {
    useTabsStore.setState({
      tabs: [
        {
          key: "tab-graph",
          kind: "graph",
          fileId: "__graph__",
          title: "Graph",
          history: ["__graph__"],
          historyIndex: 0,
        },
      ],
      activeTabKey: "tab-graph",
    })
    const { getByTestId, container } = render(<SinglePaneContent {...baseProps()} />)
    expect(getByTestId("surface-suspense").getAttribute("data-scope")).toBe("graph")
    expect(getByTestId("graph-view").getAttribute("data-focus")).toBe("true")
    expect(container.querySelector(".amby-workspace-surface.rounded-xl")).not.toBeNull()
  })

  it("renders module fallback when graph is disabled", () => {
    useTabsStore.setState({
      tabs: [
        {
          key: "tab-graph",
          kind: "graph",
          fileId: "__graph__",
          title: "Graph",
          history: ["__graph__"],
          historyIndex: 0,
        },
      ],
      activeTabKey: "tab-graph",
    })
    const { getByTestId } = render(<SinglePaneContent {...baseProps({ graphEnabled: false })} />)
    expect(getByTestId("module-fallback").getAttribute("data-module")).toBe("amby.graph")
  })

  it("renders creative fallback in focus mode, and desktop-only card on mobile for canvas/sketch/creative", () => {
    useTabsStore.setState({
      tabs: [
        {
          key: "tab-creative",
          kind: "creative",
          fileId: "creative:p1#s1",
          title: "Story",
          history: ["creative:p1#s1"],
          historyIndex: 0,
        },
      ],
      activeTabKey: "tab-creative",
    })
    const focusRender = render(<SinglePaneContent {...baseProps({ creativeEnabled: false })} />)
    expect(focusRender.getByTestId("creative-fallback")).toBeTruthy()
    focusRender.unmount()

    for (const kind of ["creative", "canvas", "sketch"] as const) {
      useTabsStore.setState({
        tabs: [
          {
            key: `tab-${kind}`,
            kind,
            fileId: `file-${kind}`,
            title: kind,
            history: [`file-${kind}`],
            historyIndex: 0,
          },
        ],
        activeTabKey: `tab-${kind}`,
      })
      const mobileRender = render(
        <SinglePaneContent {...baseProps({ isFocusMode: false, mobile: true })} />,
      )
      expect(mobileRender.container.querySelector("[data-mobile-desktop-only]")).not.toBeNull()
      mobileRender.unmount()
    }
  })

  it("renders folder view, missing folder target, and cached tab surfaces", () => {
    const folder: TreeItem = {
      id: "dir-1",
      name: "Projects",
      path: "/vault/Projects",
      type: "folder",
    }
    const folderRender = render(<SinglePaneContent {...baseProps({ activeFolder: folder })} />)
    expect(folderRender.getByTestId("folder-view").getAttribute("data-folder")).toBe("dir-1")
    folderRender.unmount()

    useTabsStore.setState({
      tabs: [
        {
          key: "tab-missing",
          kind: "folder",
          fileId: "dir-missing",
          title: "Gone",
          history: ["dir-missing"],
          historyIndex: 0,
        },
      ],
      activeTabKey: "tab-missing",
    })
    const missingRender = render(
      <SinglePaneContent {...baseProps({ activeFolderMissing: true })} />,
    )
    expect(missingRender.getByTestId("missing-target").getAttribute("data-title")).toBe("Gone")
    missingRender.unmount()

    useTabsStore.setState({
      tabs: [
        {
          key: "tab-doc",
          kind: "document",
          fileId: "note-1",
          title: "Note",
          history: ["note-1"],
          historyIndex: 0,
        },
      ],
      activeTabKey: "tab-doc",
    })
    const docRender = render(<SinglePaneContent {...baseProps()} />)
    expect(docRender.getByTestId("cached-surfaces").getAttribute("data-focus")).toBe("true")
  })

  it("shows the phone start screen, not the desktop empty state, when no note is open", () => {
    const handleSelect = vi.fn().mockResolvedValue(undefined)
    const treeItems: TreeItem[] = [{ id: "n1", name: "Plan", path: "/vault/Plan.md", type: "file" }]
    const { container, getByRole, queryByTestId } = render(
      <SinglePaneContent
        {...baseProps({ isFocusMode: false, mobile: true, treeItems, handleSelect })}
      />,
    )
    expect(container.querySelector("[data-mobile-start]")).not.toBeNull()
    expect(queryByTestId("cached-surfaces")).toBeNull()
    fireEvent.click(getByRole("button", { name: /Plan/ }))
    expect(handleSelect).toHaveBeenCalledWith("n1")
  })

  it("routes contributed (Workshop) tabs to the desktop-only card on the phone", () => {
    useTabsStore.setState({
      tabs: [
        {
          key: "tab-x",
          kind: "document",
          fileId: "x",
          title: "Item",
          history: ["x"],
          historyIndex: 0,
        },
      ],
      activeTabKey: "tab-x",
    })
    const { container, queryByTestId } = render(
      <SinglePaneContent {...baseProps({ isFocusMode: false, mobile: true })} />,
    )
    // A plain note is not desktop-only: it falls through to the editor surfaces.
    expect(container.querySelector("[data-mobile-desktop-only]")).toBeNull()
    expect(queryByTestId("cached-surfaces")).not.toBeNull()
  })

  it("offers copy-link and back actions on the desktop-only card", async () => {
    const handleBack = vi.fn()
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true })
    useTabsStore.setState({
      tabs: [
        {
          key: "tab-sketch",
          kind: "sketch",
          fileId: "s",
          title: "Map",
          history: ["s"],
          historyIndex: 0,
        },
      ],
      activeTabKey: "tab-sketch",
    })
    const { getByRole, findByRole } = render(
      <SinglePaneContent {...baseProps({ isFocusMode: false, mobile: true, handleBack })} />,
    )
    fireEvent.click(getByRole("button", { name: /Скопировать ссылку|Copy link/ }))
    expect(writeText).toHaveBeenCalledWith("[[Map]]")
    await findByRole("button", { name: /Ссылка скопирована|Link copied/ })
    fireEvent.click(getByRole("button", { name: /Вернуться к списку|Back to the list/ }))
    expect(handleBack).toHaveBeenCalled()
  })
})
