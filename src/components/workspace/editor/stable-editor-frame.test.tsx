// @vitest-environment happy-dom
import * as React from "react"
import { act, cleanup, render } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { moduleHost, useEditorExtensions } from "@/lib/modules/host"
import type { EditorFrameProps } from "@/lib/modules/host/editor-types"
import { StableEditorFrame } from "./stable-editor-frame"

const PLUGIN_ID = "test.stable-frame"

const frameProps = {
  noteId: "note-1",
  content: "text",
  canJump: true,
  scrollToHeading: () => {},
}

function PlainFrame({ children }: EditorFrameProps) {
  return <div data-testid="plain-frame">{children}</div>
}

/** Records whether its own DOM is in the document when its layout effect runs. */
function Probe({ log }: { log: boolean[] }) {
  const ref = React.useRef<HTMLDivElement>(null)
  React.useLayoutEffect(() => {
    log.push(Boolean(ref.current?.isConnected))
  }, [log])
  return <div ref={ref} data-testid="probe" />
}

afterEach(async () => {
  cleanup()
  await moduleHost.disposeInstalledModule(PLUGIN_ID)
  moduleHost.setThirdPartyPluginsEnabled(false)
})

describe("StableEditorFrame", () => {
  it("has the editor in the document when the editor's layout effects run, without a frame", () => {
    const log: boolean[] = []
    const view = render(<StableEditorFrame frameProps={frameProps} editor={<Probe log={log} />} />)
    expect(log).toEqual([true])
    expect(view.getByTestId("probe").isConnected).toBe(true)
  })

  it("has the editor in the document when the editor's layout effects run, with a frame at mount", () => {
    const log: boolean[] = []
    const view = render(
      <StableEditorFrame
        editorFrame={PlainFrame}
        frameProps={frameProps}
        editor={<Probe log={log} />}
      />,
    )
    expect(log).toEqual([true])
    // The frame is there too, and the editor ends up inside it.
    expect(view.getByTestId("plain-frame").contains(view.getByTestId("probe"))).toBe(true)
  })

  it("has the editor in the document at mount with a plugin frame that appears through the provider host", async () => {
    moduleHost.setThirdPartyPluginsEnabled(true)
    moduleHost.registerModule({
      manifest: {
        formatVersion: 1,
        id: PLUGIN_ID,
        name: "Frame",
        version: "1.0.0",
        publisher: "Test",
        kind: "community",
        minAppVersion: "0.1.5",
        permissions: [],
      },
      activate(api) {
        api.editorExtensions.register({ id: "frame", EditorFrame: PlainFrame })
      },
    })
    await act(async () => {
      await moduleHost.activateModule(PLUGIN_ID, "/vault")
    })

    const log: boolean[] = []
    function Pane() {
      const host = useEditorExtensions()[0]
      const Provider = host.NoteProvider!
      return (
        <Provider noteId="note-1">
          <StableEditorFrame
            editorFrame={host.EditorFrame}
            frameProps={frameProps}
            editor={<Probe log={log} />}
          />
        </Provider>
      )
    }
    const view = render(<Pane />)
    expect(log).toEqual([true])
    const probe = view.getByTestId("probe")
    expect(probe.isConnected).toBe(true)
    // Once the frame has mounted in the provider branch the editor moved into it, same element.
    expect(view.getByTestId("plain-frame").contains(probe)).toBe(true)
    expect(view.getByTestId("probe")).toBe(probe)
    expect(log).toEqual([true])
  })

  it("keeps the editor connected in the fallback slot across disable, re-enable, and disable when a plugin provides both NoteProvider and EditorFrame", async () => {
    function PassthroughProvider({
      children,
    }: {
      noteId: string | null
      children: React.ReactNode
    }) {
      return <div data-testid="plugin-provider">{children}</div>
    }
    const registerPlugin = () => {
      moduleHost.setThirdPartyPluginsEnabled(true)
      moduleHost.registerModule({
        manifest: {
          formatVersion: 1,
          id: PLUGIN_ID,
          name: "ProviderAndFrame",
          version: "1.0.0",
          publisher: "Test",
          kind: "community",
          minAppVersion: "0.1.5",
          permissions: [],
        },
        activate(api) {
          api.editorExtensions.register({
            id: "provider-and-frame",
            NoteProvider: PassthroughProvider,
            EditorFrame: PlainFrame,
          })
        },
      })
    }

    registerPlugin()
    await act(async () => {
      await moduleHost.activateModule(PLUGIN_ID, "/vault")
    })

    const log: boolean[] = []
    function Pane() {
      const host = useEditorExtensions()[0]
      const Provider = host.NoteProvider!
      return (
        <Provider noteId="note-1">
          <StableEditorFrame
            editorFrame={host.EditorFrame}
            frameProps={frameProps}
            editor={<Probe log={log} />}
          />
        </Provider>
      )
    }

    const view = render(<Pane />)
    const probe = view.getByTestId("probe")
    expect(view.getByTestId("plain-frame").contains(probe)).toBe(true)

    // Disable: NoteProvidersBranch remounts the outlet while its stale entry is being removed;
    // the stale frame must not steal the editor host out of the fallback slot.
    await act(async () => {
      await moduleHost.deactivateModule(PLUGIN_ID)
    })
    expect(view.queryByTestId("plain-frame")).toBeNull()
    expect(view.getByTestId("probe")).toBe(probe)
    expect(probe.isConnected).toBe(true)

    // Re-enable: same probe element moves into the newly mounted frame.
    registerPlugin()
    await act(async () => {
      await moduleHost.activateModule(PLUGIN_ID, "/vault")
    })
    expect(view.getByTestId("plain-frame").contains(probe)).toBe(true)
    expect(probe.isConnected).toBe(true)

    // Disable again: same probe stays connected in the fallback slot.
    await act(async () => {
      await moduleHost.deactivateModule(PLUGIN_ID)
    })
    expect(view.queryByTestId("plain-frame")).toBeNull()
    expect(view.getByTestId("probe")).toBe(probe)
    expect(probe.isConnected).toBe(true)
  })

  it("does not re-render an outlet-hosted EditorFrame on unrelated parent renders with equal frameProps values", async () => {
    let frameRenders = 0
    function CountingFrame({ children }: EditorFrameProps) {
      frameRenders += 1
      return <div data-testid="counting-frame">{children}</div>
    }
    moduleHost.setThirdPartyPluginsEnabled(true)
    moduleHost.registerModule({
      manifest: {
        formatVersion: 1,
        id: PLUGIN_ID,
        name: "CountingFrame",
        version: "1.0.0",
        publisher: "Test",
        kind: "community",
        minAppVersion: "0.1.5",
        permissions: [],
      },
      activate(api) {
        api.editorExtensions.register({ id: "counting", EditorFrame: CountingFrame })
      },
    })
    await act(async () => {
      await moduleHost.activateModule(PLUGIN_ID, "/vault")
    })

    const scrollToHeading = () => {}
    function Pane({ tick }: { tick: number }) {
      const host = useEditorExtensions()[0]
      const Provider = host.NoteProvider!
      return (
        <Provider noteId="note-1">
          <div data-tick={tick}>
            <StableEditorFrame
              editorFrame={host.EditorFrame}
              frameProps={{
                noteId: "note-1",
                content: "text",
                canJump: true,
                scrollToHeading,
                appendMissingHeadings: () => "unchanged",
              }}
              editor={<Probe log={[]} />}
            />
          </div>
        </Provider>
      )
    }

    const view = render(<Pane tick={0} />)
    expect(view.getByTestId("counting-frame")).toBeTruthy()
    const rendersAfterMount = frameRenders

    // Re-render with fresh inline frameProps and appendMissingHeadings closure, same values.
    view.rerender(<Pane tick={1} />)
    view.rerender(<Pane tick={2} />)
    expect(frameRenders).toBe(rendersAfterMount)
  })
})
