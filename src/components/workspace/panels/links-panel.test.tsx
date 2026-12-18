// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

import i18n from "@/lib/i18n"
import type { LinkGraph, PanelRenderProps } from "../panel-registry"
import { useLinkGraphStore } from "../use-link-graph-store"
import { LinksPanel } from "./links-panel"

const GRAPH: LinkGraph = {
  nodes: [
    { id: "doc-a", label: "Alpha" },
    { id: "doc-b", label: "Beta" },
    { id: "doc-c", label: "Gamma" },
    { id: "doc-missing", label: "Missing", unresolved: true },
  ],
  edges: [
    { source: "doc-a", target: "doc-b", label: "Beta" },
    { source: "doc-a", target: "doc-missing", label: "Missing", unresolved: true },
    { source: "doc-c", target: "doc-a", label: "Alpha" },
    { source: "doc-b", target: "doc-c", label: "Gamma" },
  ],
}

function makeProps(overrides: Partial<PanelRenderProps> = {}): PanelRenderProps {
  return {
    treeItems: [],
    selectedId: "doc-a",
    vault: "/vault",
    onSelect: vi.fn(),
    onOpenVault: vi.fn(),
    currentDocId: "doc-a",
    onSelectLink: vi.fn(),
    ...overrides,
  }
}

afterEach(() => {
  cleanup()
  useLinkGraphStore.getState().reset()
})

describe("LinksPanel", () => {
  it("lists and filters outgoing links and backlinks for the current document", () => {
    useLinkGraphStore.getState().setGraph(GRAPH)
    const onSelectLink = vi.fn()
    render(<LinksPanel {...makeProps({ onSelectLink })} />)

    // Default tab is outgoing: Alpha -> Beta and Alpha -> Missing (unresolved).
    expect(screen.getByText("Beta")).toBeTruthy()
    expect(screen.getByText("Missing")).toBeTruthy()

    // Clicking a resolved link calls onSelectLink; unresolved link is disabled.
    fireEvent.click(screen.getByText("Beta").closest("button")!)
    expect(onSelectLink).toHaveBeenCalledWith("doc-b")
    expect(screen.getByText("Missing").closest("button")!.disabled).toBe(true)

    // Filter outgoing by query.
    const searchInput = screen.getByRole("textbox")
    fireEvent.change(searchInput, { target: { value: "beta" } })
    expect(screen.getByText("Beta")).toBeTruthy()
    expect(screen.queryByText("Missing")).toBeNull()

    // Switch to Backlinks tab and verify filtering.
    fireEvent.change(searchInput, { target: { value: "" } })
    const backlinksTab = screen.getByRole("tab", { name: i18n.t("linksPanel.backlinks") })
    fireEvent.mouseDown(backlinksTab)
    fireEvent.click(backlinksTab)
    expect(screen.getByText("Gamma")).toBeTruthy()

    fireEvent.change(searchInput, { target: { value: "zzz" } })
    expect(screen.queryByText("Gamma")).toBeNull()
  })

  it("opens the All links dialog, filters all edges, and selects a link", async () => {
    useLinkGraphStore.getState().setGraph(GRAPH)
    const onSelectLink = vi.fn()
    render(<LinksPanel {...makeProps({ onSelectLink })} />)

    // Open the All links dialog.
    const allButton = screen.getByRole("button", { name: i18n.t("linksPanel.all") })
    fireEvent.click(allButton)

    const dialog = await screen.findByRole("dialog")
    expect(dialog.textContent).toContain("Alpha")
    expect(dialog.textContent).toContain("Beta")
    expect(dialog.textContent).toContain("Gamma")

    // Filter inside the dialog so only Beta -> Gamma matches.
    const inputs = screen.getAllByRole("textbox")
    const dialogInput = inputs[inputs.length - 1]
    fireEvent.change(dialogInput, { target: { value: "gamma" } })
    expect(dialog.textContent).toContain("Gamma")
    expect(dialog.textContent).not.toContain("Missing")

    // Clicking a source/target button calls onSelectLink and closes the dialog.
    const gammaButton = Array.from(dialog.querySelectorAll("button")).find(
      (btn) => btn.textContent?.trim() === "Gamma",
    )
    expect(gammaButton).toBeTruthy()
    fireEvent.click(gammaButton!)
    expect(onSelectLink).toHaveBeenCalledWith("doc-c")
  })
})
