// @vitest-environment happy-dom

import { act, cleanup, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import i18n from "@/lib/i18n"
import { moduleHost } from "@/lib/modules/host"
import { ActivityBar } from "./activity-bar"
import { dockShowsButton, useWorkshopPlacementStore } from "./creative/creative-placement-store"
import type { ActivityButton } from "./panel-registry"

const buttons: ActivityButton[] = [
  { defId: "files", side: "left", order: 0 },
  { defId: "creative", side: "left", order: 5 },
  { defId: "creativeTree", side: "left", order: 5.5 },
]

function bar(list: ActivityButton[] = buttons) {
  return render(
    <ActivityBar
      side="left"
      buttons={list}
      activeView="files"
      isPanelOpen
      onActivate={vi.fn()}
      onPointerDownButton={() => vi.fn()}
      draggingId={null}
      onOpenSettings={vi.fn()}
    />,
  )
}

const DESK = "Мастерская"
const TREE = "Дерево Мастерской"

describe("the workshop's two dock buttons", () => {
  beforeEach(async () => {
    await i18n.changeLanguage("ru")
    await moduleHost.activateModule("amby.databases", "/vault")
    await moduleHost.activateModule("amby.creative", "/vault")
  })
  afterEach(async () => {
    cleanup()
    await moduleHost.deactivateModule("amby.creative")
    useWorkshopPlacementStore.setState({ placement: "button" })
  })

  it("filters only the tree button by placement", () => {
    expect(dockShowsButton("creativeTree", "dock")).toBe(true)
    expect(dockShowsButton("creativeTree", "button")).toBe(false)
    expect(dockShowsButton("creative", "button")).toBe(true)
    expect(dockShowsButton("files", "button")).toBe(true)
  })

  it("button placement: the desk button is in the dock, the tree button is not", () => {
    useWorkshopPlacementStore.setState({ placement: "button" })
    bar()
    expect(screen.getByRole("button", { name: DESK })).not.toBeNull()
    expect(screen.queryByRole("button", { name: TREE })).toBeNull()
  })

  it("dock placement: both buttons, and a change follows at once without touching the layout", () => {
    useWorkshopPlacementStore.setState({ placement: "dock" })
    bar()
    expect(screen.getByRole("button", { name: DESK })).not.toBeNull()
    expect(screen.getByRole("button", { name: TREE })).not.toBeNull()
    act(() => useWorkshopPlacementStore.getState().setPlacement("button"))
    expect(screen.getByRole("button", { name: DESK })).not.toBeNull()
    expect(screen.queryByRole("button", { name: TREE })).toBeNull()
    expect(buttons[2]).toEqual({ defId: "creativeTree", side: "left", order: 5.5 })
    act(() => useWorkshopPlacementStore.getState().setPlacement("dock"))
    expect(screen.getByRole("button", { name: TREE })).not.toBeNull()
  })

  it("the desk button opens the desk", () => {
    const openWorkshop = vi.fn()
    const command = moduleHost.commands.getCommand("creative")
    expect(command?.kind).toBe("action")
    ;(command as { invoke: (c: unknown) => void }).invoke({ openWorkshop })
    expect(openWorkshop).toHaveBeenCalled()
  })

  it("module off: neither button is registered", async () => {
    await moduleHost.deactivateModule("amby.creative")
    useWorkshopPlacementStore.setState({ placement: "dock" })
    bar()
    expect(screen.queryByRole("button", { name: DESK })).toBeNull()
    expect(screen.queryByRole("button", { name: TREE })).toBeNull()
  })
})
