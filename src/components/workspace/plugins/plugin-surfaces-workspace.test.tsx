// @vitest-environment happy-dom
import { act, cleanup, render, renderHook, screen } from "@testing-library/react"
import { FileText } from "lucide-react"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { PanelDef } from "../panel-registry"
import { moduleHost } from "@/lib/modules/host/module-host"
import { buttonLabel } from "../panel-definitions"
import { getPreset, presetFingerprint, visibleLayout, withPluginPanelButtons } from "../presets"
import {
  usePluginNoteOpened,
  emitPluginNoteSaved,
  emitPluginVaultChanged,
} from "./plugin-note-events"
import { PluginTabUnavailable } from "./plugin-tab-unavailable"

const panel = (id: string, side?: "left" | "right"): PanelDef => ({
  id: id as PanelDef["id"],
  labelKey: id,
  title: () => "Reports",
  icon: FileText,
  kind: "view",
  side,
  render: () => null,
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe("dock buttons of plugin panels", () => {
  const base = [
    { defId: "files", side: "left" as const, order: 0 },
    { defId: "info", side: "right" as const, order: 3 },
  ]

  it("adds a missing button last on its side, once, and leaves a placed one alone", () => {
    const next = withPluginPanelButtons(base, [
      panel("x.y:a", "left"),
      panel("x.y:b"),
      panel("tags"),
    ])
    expect(next.slice(2)).toEqual([
      { defId: "x.y:a", side: "left", order: 1 },
      { defId: "x.y:b", side: "right", order: 4 },
    ])
    expect(withPluginPanelButtons(next, [panel("x.y:a", "right")])).toBe(next)
  })

  it("keeps the place of a panel while its plugin is off, and does not call the preset changed", () => {
    const preset = getPreset(null)
    const hidden = { defId: "x.y:a", side: "left" as const, order: 9, hidden: true }
    const layout = visibleLayout({ ...preset, layout: [...preset.layout, hidden] })
    expect(layout).toContainEqual(hidden)
    expect(presetFingerprint([], [...base, hidden])).toBe(presetFingerprint([], base))
  })

  it("uses the name the plugin gives", () => {
    expect(buttonLabel(panel("x.y:a"), (key) => `t:${key}`)).toBe("Reports")
    expect(buttonLabel({ ...panel("tags"), title: undefined }, (key) => `t:${key}`)).toBe("t:tags")
  })
})

describe("events of the workspace", () => {
  it("reports the note in front once, and not again when only its path changes", () => {
    const emit = vi.spyOn(moduleHost.pluginEvents, "emit").mockImplementation(() => {})
    const { rerender } = renderHook(({ doc }) => usePluginNoteOpened(doc, "/v"), {
      initialProps: { doc: { id: "n1", path: "/v/a.md" } },
    })
    expect(emit).toHaveBeenLastCalledWith("noteOpened", { noteId: "n1", path: "a.md" })
    rerender({ doc: { id: "n1", path: "/v/b.md" } })
    expect(emit).toHaveBeenCalledOnce()
    rerender({ doc: { id: "c", path: "/v/board.canvas" } })
    expect(emit).toHaveBeenCalledOnce()
  })

  it("sends paths from the root of the vault", () => {
    const emit = vi.spyOn(moduleHost.pluginEvents, "emit").mockImplementation(() => {})
    emitPluginNoteSaved({ id: "database:1", noteId: "n1", path: "/v/d/a.md" }, "/v")
    expect(emit).toHaveBeenLastCalledWith("noteSaved", { noteId: "n1", path: "d/a.md" })
    emitPluginVaultChanged(["/v/a.md", "/v/a.md", "/v/d/b.png"], "/v")
    expect(emit).toHaveBeenLastCalledWith("vaultChanged", { paths: ["a.md", "d/b.png"] })
  })
})

it("says which plugin a tab waits for", () => {
  act(() => {
    render(
      <PluginTabUnavailable
        tab={{
          key: "t",
          kind: "x.y:report",
          fileId: "f",
          title: "R",
          history: [],
          historyIndex: 0,
        }}
      />,
    )
  })
  expect(screen.getByRole("status").textContent).toContain("x.y")
  expect(screen.getByRole("button")).toBeTruthy()
})
