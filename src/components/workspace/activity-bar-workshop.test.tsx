// @vitest-environment happy-dom

import { act, cleanup, render, screen } from "@testing-library/react"
import { Feather, ListTree } from "lucide-react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import i18n from "@/lib/i18n"
import { moduleHost } from "@/lib/modules/host"
import { ActivityBar } from "./activity-bar"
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

const TEST_PLUGIN_ID = "amby.test-dock-plugin"
const DESK = "Мастерская"
const TREE = "Дерево Мастерской"

describe("ActivityBar contributed plugin buttons and dynamic visibility", () => {
  let dockVisible = false
  const listeners = new Set<() => void>()
  const setDockVisible = (next: boolean) => {
    dockVisible = next
    for (const listener of listeners) listener()
  }

  beforeEach(async () => {
    await i18n.changeLanguage("ru")
    dockVisible = false
    listeners.clear()
    i18n.addResourceBundle("ru", TEST_PLUGIN_ID, {
      panels: { creative: DESK, creativeTree: TREE },
    })
    moduleHost.commands.register(
      {
        id: "creative",
        labelKey: `${TEST_PLUGIN_ID}:panels.creative`,
        icon: Feather,
        kind: "action",
        invoke: (ctx) => ctx.openWorkshop?.(),
      },
      TEST_PLUGIN_ID,
    )
    moduleHost.panels.register(
      {
        id: "creativeTree",
        labelKey: `${TEST_PLUGIN_ID}:panels.creativeTree`,
        icon: ListTree,
        kind: "view",
        legacyIds: ["creative"],
        isDockVisible: () => dockVisible,
        subscribeVisibility: (listener) => {
          listeners.add(listener)
          return () => listeners.delete(listener)
        },
        render: () => <div />,
      },
      TEST_PLUGIN_ID,
    )
  })

  afterEach(() => {
    cleanup()
    moduleHost.commands.unregisterAllForModule(TEST_PLUGIN_ID)
    moduleHost.panels.unregisterAllForModule(TEST_PLUGIN_ID)
    i18n.removeResourceBundle("ru", TEST_PLUGIN_ID)
  })

  it("hides the dynamic panel button while isDockVisible is false", () => {
    bar()
    expect(screen.getByRole("button", { name: DESK })).not.toBeNull()
    expect(screen.queryByRole("button", { name: TREE })).toBeNull()
  })

  it("reactively shows and hides the dynamic panel button without mutating layout", () => {
    setDockVisible(true)
    bar()
    expect(screen.getByRole("button", { name: DESK })).not.toBeNull()
    expect(screen.getByRole("button", { name: TREE })).not.toBeNull()
    act(() => setDockVisible(false))
    expect(screen.getByRole("button", { name: DESK })).not.toBeNull()
    expect(screen.queryByRole("button", { name: TREE })).toBeNull()
    expect(buttons[2]).toEqual({ defId: "creativeTree", side: "left", order: 5.5 })
    act(() => setDockVisible(true))
    expect(screen.getByRole("button", { name: TREE })).not.toBeNull()
  })

  it("invokes the contributed action command with context", () => {
    const openWorkshop = vi.fn()
    const command = moduleHost.commands.getCommand("creative")
    expect(command?.kind).toBe("action")
    ;(command as { invoke: (c: unknown) => void }).invoke({ openWorkshop })
    expect(openWorkshop).toHaveBeenCalled()
  })

  it("removes both buttons when the plugin unregisters its contributions", () => {
    setDockVisible(true)
    moduleHost.commands.unregisterAllForModule(TEST_PLUGIN_ID)
    moduleHost.panels.unregisterAllForModule(TEST_PLUGIN_ID)
    bar()
    expect(screen.queryByRole("button", { name: DESK })).toBeNull()
    expect(screen.queryByRole("button", { name: TREE })).toBeNull()
  })
})
