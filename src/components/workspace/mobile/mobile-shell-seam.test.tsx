// @vitest-environment happy-dom
import { cleanup, render, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import "@/lib/i18n"

const platform = vi.hoisted(() => ({ isMobileShell: vi.fn(() => false) }))
vi.mock("@/lib/platform", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/platform")>()
  return { ...actual, isMobileShell: platform.isMobileShell }
})

import { useMobileChromeStore } from "./mobile-chrome-store"
import { WorkspaceOrchestration } from "../workspace-orchestration"
import { useDocStore } from "../use-doc-store"
import { useTabsStore } from "../use-tabs-store"
import { useVaultStore } from "../use-vault-store"

describe("WorkspaceOrchestration mobile shell seam", () => {
  beforeEach(() => {
    localStorage.clear()
    platform.isMobileShell.mockReturnValue(false)
    useVaultStore.setState({ vault: "/vault", startupResolved: true })
    useDocStore.getState().setDoc("note-1", {
      id: "note-1",
      title: "Plan",
      content: "# Plan\n\nBody\n",
      created: "",
      modified: "",
      wordCount: 2,
      path: "/vault/Plan.md",
      source: "# Plan\n\nBody\n",
    })
    useTabsStore.getState().openItem({ kind: "document", fileId: "note-1", title: "Plan" })
  })

  afterEach(() => {
    cleanup()
    useDocStore.getState().clearDocs()
    useTabsStore.setState({ tabs: [], activeTabKey: "" })
  })

  it("mounts the mobile shell when isMobileShell() is true", async () => {
    platform.isMobileShell.mockReturnValue(true)
    const { container } = render(<WorkspaceOrchestration />)
    await waitFor(() => {
      expect(container.querySelector("[data-mobile-shell]")).not.toBeNull()
    })
    expect(container.querySelector("[data-mobile-header-islands]")).not.toBeNull()
    expect(container.querySelector("[data-mobile-bottom-islands]")).not.toBeNull()
    await waitFor(() => expect(useMobileChromeStore.getState().title).toBe("Plan"), {
      timeout: 3000,
    })
    expect(useMobileChromeStore.getState().undo).toBeTypeOf("function")
  })

  it("never mounts the mobile shell on desktop", async () => {
    platform.isMobileShell.mockReturnValue(false)
    const { container } = render(<WorkspaceOrchestration />)
    await waitFor(() => {
      expect(container.querySelector("header")).not.toBeNull()
    })
    expect(container.querySelector("[data-mobile-shell]")).toBeNull()
  })
})

describe("mobile shell body marker", () => {
  beforeEach(() => {
    localStorage.clear()
    platform.isMobileShell.mockReturnValue(true)
    useVaultStore.setState({ vault: "/vault", startupResolved: true })
  })

  afterEach(() => {
    cleanup()
  })

  it("marks the body while the shell is mounted and clears it on unmount", async () => {
    const { container, unmount } = render(<WorkspaceOrchestration />)
    await waitFor(() => {
      expect(container.querySelector("[data-mobile-shell]")).not.toBeNull()
    })
    expect(document.body.hasAttribute("data-mobile-root")).toBe(true)
    expect(document.querySelectorAll("[data-mobile-shell]")).toHaveLength(1)
    unmount()
    expect(document.body.hasAttribute("data-mobile-root")).toBe(false)
  })
})
