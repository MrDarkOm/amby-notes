// @vitest-environment happy-dom
import * as React from "react"
import { act, cleanup, render } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

afterEach(() => {
  cleanup()
  vi.doUnmock("../editor/stable-editor-frame")
  vi.resetModules()
})

describe("host editor contexts of the note provider host", () => {
  it("are registered by cached-document-editor itself, not by the lazily loaded editor chunk", async () => {
    vi.resetModules()
    const editorChunkLoaded = vi.fn()
    // The editor chunk used to be the only place that registered the contexts.
    vi.doMock("../editor/stable-editor-frame", () => {
      editorChunkLoaded()
      return { StableEditorFrame: () => null }
    })
    const plugin = await import("@/lib/modules/host/plugin-contributions")
    expect(plugin.resolveHostEditorContexts()).toBeNull()

    await import("./cached-document-editor")

    const headingHints = await import("../editor/heading-hints-context")
    const notePages = await import("../editor/note-pages-context")
    const contexts = plugin.resolveHostEditorContexts()
    expect(contexts?.HeadingHintsContext).toBe(headingHints.HeadingHintsContext)
    expect(contexts?.NotePageAboveContext).toBe(notePages.NotePageAboveContext)
    expect(contexts?.NotePagesDossierContext).toBe(notePages.NotePagesDossierContext)
    expect(editorChunkLoaded).not.toHaveBeenCalled()
  })

  it("bridge a NoteProvider's values to the first note even though the editor chunk loads later", async () => {
    vi.resetModules()
    await import("./cached-document-editor")
    const { moduleHost, useEditorExtensions } = await import("@/lib/modules/host")
    const { HeadingHintsContext } = await import("../editor/heading-hints-context")
    const { NotePagesDossierContext } = await import("../editor/note-pages-context")

    function Provider({ children }: { noteId: string | null; children: React.ReactNode }) {
      return (
        <NotePagesDossierContext.Provider value={true}>
          <HeadingHintsContext.Provider value={new Map([["Title", "hint"]])}>
            {children}
          </HeadingHintsContext.Provider>
        </NotePagesDossierContext.Provider>
      )
    }
    moduleHost.setThirdPartyPluginsEnabled(true)
    moduleHost.registerModule({
      manifest: {
        formatVersion: 1,
        id: "test.first-note",
        name: "First note",
        version: "1.0.0",
        publisher: "Test",
        kind: "community",
        minAppVersion: "0.1.5",
        permissions: [],
      },
      activate(api) {
        api.editorExtensions.register({ id: "first-note", NoteProvider: Provider })
      },
    })
    await act(async () => {
      await moduleHost.activateModule("test.first-note", "/vault")
    })

    let seen: { hint: string | undefined; dossier: boolean } | null = null
    function Probe() {
      const hints = React.useContext(HeadingHintsContext)
      const dossier = React.useContext(NotePagesDossierContext)
      seen = { hint: hints?.get("Title"), dossier }
      return null
    }
    function Host() {
      const Stable = useEditorExtensions()[0].NoteProvider!
      return (
        <Stable noteId="note-1">
          <Probe />
        </Stable>
      )
    }
    render(<Host />)
    expect(seen).toEqual({ hint: "hint", dossier: true })
    await moduleHost.disposeInstalledModule("test.first-note")
    moduleHost.setThirdPartyPluginsEnabled(false)
  })

  it("passes null noteId to NoteProvider-only plugins and doc id when an EditorFrame plugin is active", async () => {
    vi.resetModules()
    const { moduleHost, useEditorExtensions } = await import("@/lib/modules/host")
    const { getManagedEditorFrameRegistry } =
      await import("@/lib/modules/host/plugin-contributions")
    const received: Array<string | null> = []
    function OnlyProvider({
      noteId,
      children,
    }: {
      noteId: string | null
      children: React.ReactNode
    }) {
      received.push(noteId)
      return <>{children}</>
    }
    function Frame({ children }: { children: React.ReactNode }) {
      return <>{children}</>
    }
    moduleHost.setThirdPartyPluginsEnabled(true)
    moduleHost.registerModule({
      manifest: {
        formatVersion: 1,
        id: "test.provider-only",
        name: "Provider only",
        version: "1.0.0",
        publisher: "Test",
        kind: "community",
        minAppVersion: "0.1.5",
        permissions: [],
      },
      activate(api) {
        api.editorExtensions.register({ id: "po", NoteProvider: OnlyProvider })
      },
    })
    await act(async () => {
      await moduleHost.activateModule("test.provider-only", "/vault")
    })

    function Probe({ docId }: { docId: string }) {
      const host = useEditorExtensions()[0]
      const managedGetter = getManagedEditorFrameRegistry(host.EditorFrame)
      const hasEditorFrame = managedGetter
        ? Boolean(managedGetter()?.getEditorFrames().length)
        : Boolean(host.EditorFrame)
      const noteIdForProviders = hasEditorFrame ? docId : null
      const Provider = host.NoteProvider!
      return <Provider noteId={noteIdForProviders}>{null}</Provider>
    }

    render(<Probe docId="note-42" />)
    expect(received[received.length - 1]).toBeNull()

    moduleHost.registerModule({
      manifest: {
        formatVersion: 1,
        id: "test.with-frame",
        name: "With frame",
        version: "1.0.0",
        publisher: "Test",
        kind: "community",
        minAppVersion: "0.1.5",
        permissions: [],
      },
      activate(api) {
        api.editorExtensions.register({ id: "wf", EditorFrame: Frame })
      },
    })
    await act(async () => {
      await moduleHost.activateModule("test.with-frame", "/vault")
    })
    expect(received[received.length - 1]).toBe("note-42")

    await moduleHost.disposeInstalledModule("test.with-frame")
    await moduleHost.disposeInstalledModule("test.provider-only")
    moduleHost.setThirdPartyPluginsEnabled(false)
  })
})
