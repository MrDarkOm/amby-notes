// @vitest-environment happy-dom
import { act, cleanup, render, screen } from "@testing-library/react"
import * as React from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { CANVAS_MODULE_DEFINITION } from "@/components/workspace/canvas/canvas-module"
import { ModuleHost } from "./module-host"
import { QuarantineManager, SafeModeState } from "./safe-mode"
import type { DocumentEditorContribution, DocumentEditorProps, ModuleDefinition } from "./sdk"

afterEach(cleanup)

function createHost() {
  return new ModuleHost({ quarantine: new QuarantineManager(), safeMode: new SafeModeState() })
}

function definition(id: string, editor: DocumentEditorContribution): ModuleDefinition {
  return {
    manifest: {
      formatVersion: 1,
      id,
      name: id,
      version: "1.0.0",
      publisher: "Test",
      kind: "official",
      minAppVersion: "0.1.10",
      permissions: [],
    },
    activate: (api) => {
      api.documentEditors.register(editor)
    },
  }
}

const props: DocumentEditorProps = { value: "{}", onChange: () => {}, vault: null }

describe("document editor contributions", () => {
  it("lists the editors of a module and of a plugin only while they are on", async () => {
    const host = createHost()
    host.registerModule(CANVAS_MODULE_DEFINITION)
    host.registerModule(
      definition("amby.excalidraw", {
        layer: "sketch",
        load: async () => ({ default: () => null }),
      }),
    )
    expect(host.documentEditors.getComponent("canvas")).toBeNull()

    await host.syncWithWorkspace(["amby.canvas", "amby.excalidraw"], "/vault")
    expect(host.documentEditors.getComponent("canvas")).not.toBeNull()
    expect(host.documentEditors.getComponent("sketch")).not.toBeNull()

    await host.syncWithWorkspace(["amby.canvas"], "/vault")
    expect(host.documentEditors.getComponent("canvas")).not.toBeNull()
    expect(host.documentEditors.getComponent("sketch")).toBeNull()
  })

  it("does not load the editor code on activation and loads it once on first render", async () => {
    const host = createHost()
    const load = vi.fn(async () => ({
      default: ({ value }: DocumentEditorProps) => <p>board {value}</p>,
    }))
    host.registerModule(definition("amby.canvas", { layer: "canvas", load }))
    await host.syncWithWorkspace(["amby.canvas"], "/vault")
    expect(load).not.toHaveBeenCalled()

    const Editor = host.documentEditors.getComponent("canvas")!
    expect(host.documentEditors.getComponent("canvas")).toBe(Editor)
    await act(async () => {
      render(
        <React.Suspense fallback="loading">
          <Editor {...props} />
        </React.Suspense>,
      )
    })
    expect(await screen.findByText("board {}")).toBeTruthy()
    expect(load).toHaveBeenCalledTimes(1)
  })

  it("gives a fresh component after a failed load, so a retry loads again", async () => {
    const host = createHost()
    const load = vi
      .fn()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue({ default: () => <p>loaded</p> })
    host.registerModule(definition("amby.canvas", { layer: "canvas", load }))
    await host.syncWithWorkspace(["amby.canvas"], "/vault")
    const First = host.documentEditors.getComponent("canvas")!
    class Catch extends React.Component<{ children: React.ReactNode }, { failed: boolean }> {
      override state = { failed: false }
      static getDerivedStateFromError() {
        return { failed: true }
      }
      override render() {
        return this.state.failed ? "failed" : this.props.children
      }
    }
    vi.spyOn(console, "error").mockImplementation(() => {})
    await act(async () => {
      render(
        <Catch>
          <React.Suspense fallback="loading">
            <First {...props} />
          </React.Suspense>
        </Catch>,
      )
    })
    expect(await screen.findByText("failed")).toBeTruthy()
    const Second = host.documentEditors.getComponent("canvas")!
    expect(Second).not.toBe(First)
    await act(async () => {
      render(
        <React.Suspense fallback="loading">
          <Second {...props} />
        </React.Suspense>,
      )
    })
    expect(await screen.findByText("loaded")).toBeTruthy()
  })

  it("refuses a layer that belongs to another module and leaves its editor in place", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    const host = createHost()
    const load = async () => ({ default: () => null })
    host.registerModule(CANVAS_MODULE_DEFINITION)
    host.registerModule(definition("amby.graph", { layer: "canvas", load }))
    await host.syncWithWorkspace(["amby.canvas", "amby.graph"], "/vault")
    expect(host.isModuleActive("amby.graph")).toBe(false)
    expect(host.isModuleActive("amby.canvas")).toBe(true)
    expect(host.documentEditors.getComponent("canvas")).not.toBeNull()
  })

  it("loads the code ahead once, and the first render uses it", async () => {
    const host = createHost()
    const load = vi.fn(async () => ({ default: () => <p>ready</p> }))
    host.registerModule(definition("amby.canvas", { layer: "canvas", load }))
    await host.syncWithWorkspace(["amby.canvas"], "/vault")

    await host.documentEditors.preload("canvas")
    await host.documentEditors.preload("canvas")
    const Editor = host.documentEditors.getComponent("canvas")!
    await act(async () => {
      render(
        <React.Suspense fallback="loading">
          <Editor {...props} />
        </React.Suspense>,
      )
    })

    expect(await screen.findByText("ready")).toBeTruthy()
    expect(load).toHaveBeenCalledTimes(1)
  })

  it("tries again after code loaded ahead failed, and ignores a layer with no editor", async () => {
    const host = createHost()
    const load = vi
      .fn<DocumentEditorContribution["load"]>()
      .mockRejectedValueOnce(new Error("broken"))
      .mockResolvedValue({ default: () => null })
    host.registerModule(definition("amby.canvas", { layer: "canvas", load }))
    await host.syncWithWorkspace(["amby.canvas"], "/vault")

    await expect(host.documentEditors.preload("canvas")).rejects.toThrow("broken")
    await host.documentEditors.preload("canvas")
    await host.documentEditors.preload("sketch")

    expect(load).toHaveBeenCalledTimes(2)
  })
})
