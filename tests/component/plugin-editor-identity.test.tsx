// @vitest-environment happy-dom
import * as React from "react"
import { act, cleanup, render, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { Extension, Node, type Editor } from "@tiptap/core"
import { NodeSelection, Plugin, PluginKey, TextSelection } from "@tiptap/pm/state"
import { Decoration, DecorationSet } from "@tiptap/pm/view"
import { EditorView } from "@codemirror/view"
import i18n from "@/lib/i18n"
import { moduleHost, useEditorExtensions } from "@/lib/modules/host"
import type { ModuleDefinition, NoteProviderProps } from "@/lib/modules/host"
import type { EditorFrameProps, NoteTrailProps } from "@/lib/modules/host/editor-types"
import { DocumentEditor, type Document } from "@/components/workspace/editor/document-editor"
import { HeadingHintsContext } from "@/components/workspace/editor/heading-hints-context"
import {
  NotePagesDossierContext,
  NotePagesSlotContext,
} from "@/components/workspace/editor/note-pages-context"
import { WorkspaceSurfacePortalContext } from "@/components/workspace/editor/workspace-surface-context"
import { flushEditorSerializations } from "@/components/workspace/tiptap/editor-serialization-lifecycle"
import { markEditorUserIntent } from "@/components/workspace/tiptap/editor-user-intent"
import { SERIALIZE_DEBOUNCE_MS } from "@/components/workspace/tiptap/use-editor-serialization"

const TEST_PLUGIN_ID = "test.editor-identity"
const TEST_SCHEMA_PLUGIN_ID = "test.editor-schema"

const BASE_MARKDOWN = "# Title\n\n* * *\n\nFirst paragraph\n\nSecond paragraph\n"

function getProseMirror(pane: HTMLElement): (HTMLElement & { editor: Editor }) | null {
  return pane.querySelector<HTMLElement & { editor: Editor }>(".ProseMirror")
}

function getScrollContainer(pane: HTMLElement): HTMLElement | null {
  return pane.querySelector<HTMLElement>(".amby-editor-scroll")
}

/**
 * Mirrors CachedDocumentEditor + usePaneEditorProps wiring so we reproduce the real
 * workspace composition (two panes rendering the same dirty note, wrapped with
 * NoteProvider / EditorFrame / NoteTrail from `useEditorExtensions()`).
 */
function TwoPaneWorkspaceHarness({
  initialMarkdown = BASE_MARKDOWN,
  paneModes = ["live", "live"],
  onSaved,
}: {
  initialMarkdown?: string
  paneModes?: ["live" | "source", "live" | "source"]
  onSaved?: (paneIndex: number, markdown: string) => void
}) {
  const [docs, setDocs] = React.useState<[Document, Document]>(() => [
    {
      id: "note-1",
      title: "Shared Note",
      content: initialMarkdown,
      source: initialMarkdown,
      modified: "0",
      wordCount: 5,
      path: "/vault/Shared Note.md",
    },
    {
      id: "note-1",
      title: "Shared Note",
      content: initialMarkdown,
      source: initialMarkdown,
      modified: "0",
      wordCount: 5,
      path: "/vault/Shared Note.md",
    },
  ])
  const contributions = useEditorExtensions()
  const activeEditorFrame =
    contributions.find((entry) => entry.EditorFrame)?.EditorFrame ?? undefined
  const activeNoteTrail = contributions.find((entry) => entry.NoteTrail)?.NoteTrail ?? undefined
  const noteProviders = React.useMemo(
    () =>
      contributions.flatMap((c) =>
        c.NoteProvider ? [{ id: c.id, Component: c.NoteProvider }] : [],
      ),
    [contributions],
  )

  const renderPane = (index: 0 | 1) => {
    const doc = docs[index]
    const noteIdForProviders = activeEditorFrame ? doc.id : null
    const editorNode = (
      <DocumentEditor
        key={doc.id}
        document={doc}
        viewMode={paneModes[index]}
        editorFrame={activeEditorFrame}
        noteTrail={activeNoteTrail}
        onContentChange={(next) => {
          onSaved?.(index, next)
          setDocs((prev) => {
            const copy: [Document, Document] = [...prev] as [Document, Document]
            copy[index] = { ...copy[index], content: next, source: next }
            return copy
          })
        }}
      />
    )
    const wrapped = noteProviders.reduceRight<React.ReactNode>(
      (acc, { id, Component }) => (
        <Component key={id} noteId={noteIdForProviders}>
          {acc}
        </Component>
      ),
      editorNode,
    )
    return (
      <div key={index} data-testid={`pane-${index}`} className="flex min-h-0 flex-1">
        {wrapped}
      </div>
    )
  }

  return (
    <div className="flex">
      {renderPane(0)}
      {renderPane(1)}
    </div>
  )
}

const FALLBACK_PRIVATE_CONTEXT = React.createContext("")

function makeNonSchemaPlugin(
  version: string,
  privateContext?: React.Context<string>,
): ModuleDefinition {
  const decoKey = new PluginKey(`testDeco-${TEST_PLUGIN_ID}`)
  const runtimeExtension = Extension.create({
    name: "testRuntimeDeco",
    addProseMirrorPlugins() {
      return [
        new Plugin({
          key: decoKey,
          props: {
            decorations(state) {
              const decos: Decoration[] = []
              state.doc.descendants((node, pos) => {
                if (node.type.name === "paragraph") {
                  decos.push(
                    Decoration.node(pos, pos + node.nodeSize, {
                      "data-plugin-version": version,
                    }),
                  )
                }
              })
              return DecorationSet.create(state.doc, decos)
            },
          },
        }),
      ]
    },
    addKeyboardShortcuts() {
      return {
        "Mod-Shift-9": () => {
          this.editor.commands.insertContent(`[${version}]`)
          return true
        },
      }
    },
  })

  function TestNoteProvider({ children }: NoteProviderProps) {
    const inner = (
      <NotePagesDossierContext.Provider value={true}>
        <HeadingHintsContext.Provider value={new Map([["Title", `hint-${version}`]])}>
          {children}
        </HeadingHintsContext.Provider>
      </NotePagesDossierContext.Provider>
    )
    return privateContext ? (
      <privateContext.Provider value={`ctx-${version}`}>{inner}</privateContext.Provider>
    ) : (
      inner
    )
  }

  function TestEditorFrame({ children }: EditorFrameProps) {
    const privateValue = React.useContext(privateContext ?? FALLBACK_PRIVATE_CONTEXT)
    return (
      <div
        data-testid="test-editor-frame"
        data-frame-version={version}
        data-private-ctx={privateValue}
      >
        <div data-testid="frame-banner">Frame {version}</div>
        {children}
      </div>
    )
  }

  function TestBridge({ editor }: { editor: Editor }) {
    const privateValue = React.useContext(privateContext ?? FALLBACK_PRIVATE_CONTEXT)
    React.useEffect(() => {
      editor.view.dom.setAttribute("data-bridge-version", version)
      editor.view.dom.setAttribute("data-bridge-ctx", privateValue)
      return () => {
        if (!editor.isDestroyed) {
          editor.view.dom.removeAttribute("data-bridge-version")
          editor.view.dom.removeAttribute("data-bridge-ctx")
        }
      }
    }, [editor, privateValue])
    return null
  }

  return {
    manifest: {
      formatVersion: 1,
      id: TEST_PLUGIN_ID,
      name: "Test Identity Plugin",
      version,
      publisher: "Test",
      kind: "community",
      minAppVersion: "0.1.5",
      permissions: [],
    },
    activate(api) {
      api.editorExtensions.register({
        id: "test-editor-ext",
        tiptapExtensions: [runtimeExtension],
        TiptapPluginBridge: TestBridge,
        NoteProvider: TestNoteProvider,
        EditorFrame: TestEditorFrame,
      })
    },
  }
}

function makeSchemaPlugin(version: string): ModuleDefinition {
  const customNode = Node.create({
    name: "testBadgeBlock",
    group: "block",
    atom: true,
    parseHTML: () => [{ tag: `div[data-test-badge="${version}"]` }],
    renderHTML: () => ["div", { "data-test-badge": version }],
  })

  return {
    manifest: {
      formatVersion: 1,
      id: TEST_SCHEMA_PLUGIN_ID,
      name: "Test Schema Plugin",
      version,
      publisher: "Test",
      kind: "community",
      minAppVersion: "0.1.5",
      permissions: [],
    },
    activate(api) {
      api.editorExtensions.register({
        id: "test-schema-ext",
        tiptapExtensions: [customNode],
      })
    },
  }
}

describe("preserving editor identity and state during plugin changes", () => {
  beforeEach(async () => {
    await i18n.changeLanguage("ru")
    moduleHost.setThirdPartyPluginsEnabled(true)
    await moduleHost.disposeInstalledModule(TEST_PLUGIN_ID)
    await moduleHost.disposeInstalledModule(TEST_SCHEMA_PLUGIN_ID)
  })

  afterEach(async () => {
    cleanup()
    await moduleHost.disposeInstalledModule(TEST_PLUGIN_ID)
    await moduleHost.disposeInstalledModule(TEST_SCHEMA_PLUGIN_ID)
    moduleHost.setThirdPartyPluginsEnabled(false)
    vi.restoreAllMocks()
  })

  it("preserves editor instances, cursors, scroll, pending edits, and independent undo in two panes across enable, dev reload, and disable", async () => {
    const savedByPane: Array<{ pane: number; markdown: string }> = []
    const privateCtx = React.createContext("none")
    const { getByTestId } = render(
      <TwoPaneWorkspaceHarness
        onSaved={(pane, markdown) => savedByPane.push({ pane, markdown })}
      />,
    )

    const pane0 = getByTestId("pane-0")
    const pane1 = getByTestId("pane-1")
    const pm0 = getProseMirror(pane0)!
    const pm1 = getProseMirror(pane1)!
    expect(pm0).not.toBeNull()
    expect(pm1).not.toBeNull()
    const editor0 = pm0.editor
    const editor1 = pm1.editor
    expect(editor0).not.toBe(editor1)

    // Let initial mount layout frame settle before simulating user scroll.
    await act(async () => {
      await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)))
    })
    // Scroll each pane to a distinct offset.
    const scroller0 = getScrollContainer(pane0)!
    const scroller1 = getScrollContainer(pane1)!
    scroller0.scrollTop = 140
    scroller1.scrollTop = 260

    // Make distinct dirty edits in each pane and place distinct selections (before serialization flushes).
    act(() => {
      markEditorUserIntent(editor0)
      const pos0 = editor0.state.doc.content.size - 1
      editor0.view.dispatch(editor0.state.tr.insertText(" [pane0-edit]", pos0))
      // Place cursor at a specific offset inside the edited paragraph.
      const nextEnd0 = editor0.state.doc.content.size - 1
      editor0.view.dispatch(
        editor0.state.tr.setSelection(TextSelection.create(editor0.state.doc, nextEnd0 - 3)),
      )

      markEditorUserIntent(editor1)
      const pos1 = editor1.state.doc.content.size - 1
      editor1.view.dispatch(editor1.state.tr.insertText(" [pane1-edit]", pos1))
      const nextEnd1 = editor1.state.doc.content.size - 1
      editor1.view.dispatch(
        editor1.state.tr.setSelection(TextSelection.create(editor1.state.doc, nextEnd1 - 5)),
      )
    })

    const sel0Before = {
      anchor: editor0.state.selection.anchor,
      head: editor0.state.selection.head,
    }
    const sel1Before = {
      anchor: editor1.state.selection.anchor,
      head: editor1.state.selection.head,
    }

    // 1. ENABLE a plugin with NoteProvider + EditorFrame + TiptapPluginBridge + runtime ProseMirror plugin.
    await act(async () => {
      moduleHost.registerModule(makeNonSchemaPlugin("1.0.0", privateCtx))
      expect(await moduleHost.activateModule(TEST_PLUGIN_ID, "/vault")).toBe(true)
    })

    // Same Tiptap Editor instances and same ProseMirror DOM elements in both panes!
    expect(getProseMirror(pane0)).toBe(pm0)
    expect(getProseMirror(pane1)).toBe(pm1)
    expect(getProseMirror(pane0)!.editor).toBe(editor0)
    expect(getProseMirror(pane1)!.editor).toBe(editor1)
    expect(editor0.isDestroyed).toBe(false)
    expect(editor1.isDestroyed).toBe(false)

    // Selections and scroll preserved.
    expect(editor0.state.selection.anchor).toBe(sel0Before.anchor)
    expect(editor0.state.selection.head).toBe(sel0Before.head)
    expect(editor1.state.selection.anchor).toBe(sel1Before.anchor)
    expect(editor1.state.selection.head).toBe(sel1Before.head)
    expect(scroller0.scrollTop).toBe(140)
    expect(scroller1.scrollTop).toBe(260)

    // Plugin contributions are active in both panes (frame, bridge, runtime decoration, private context).
    expect(pane0.querySelector('[data-frame-version="1.0.0"]')).not.toBeNull()
    expect(pane1.querySelector('[data-frame-version="1.0.0"]')).not.toBeNull()
    expect(
      pane0.querySelector('[data-frame-version="1.0.0"]')?.getAttribute("data-private-ctx"),
    ).toBe("ctx-1.0.0")
    expect(pm0.getAttribute("data-bridge-version")).toBe("1.0.0")
    expect(pm1.getAttribute("data-bridge-version")).toBe("1.0.0")
    expect(pm0.getAttribute("data-bridge-ctx")).toBe("ctx-1.0.0")
    expect(pm0.querySelector('[data-plugin-version="1.0.0"]')).not.toBeNull()
    expect(pm1.querySelector('[data-plugin-version="1.0.0"]')).not.toBeNull()

    // 2. DEVELOPER RELOAD / UPDATE (deactivate + register new version + activate).
    await act(async () => {
      await moduleHost.deactivateModule(TEST_PLUGIN_ID)
      moduleHost.registerModule(makeNonSchemaPlugin("2.0.0", privateCtx))
      expect(await moduleHost.activateModule(TEST_PLUGIN_ID, "/vault")).toBe(true)
    })

    // Still the exact same editor instances, selections, scroll, and updated plugin contributions!
    expect(getProseMirror(pane0)!.editor).toBe(editor0)
    expect(getProseMirror(pane1)!.editor).toBe(editor1)
    expect(editor0.state.selection.anchor).toBe(sel0Before.anchor)
    expect(editor1.state.selection.anchor).toBe(sel1Before.anchor)
    expect(scroller0.scrollTop).toBe(140)
    expect(scroller1.scrollTop).toBe(260)
    expect(pane0.querySelector('[data-frame-version="2.0.0"]')).not.toBeNull()
    expect(pm0.getAttribute("data-bridge-version")).toBe("2.0.0")
    expect(pm0.querySelector('[data-plugin-version="2.0.0"]')).not.toBeNull()

    // 3. DISABLE the plugin.
    await act(async () => {
      await moduleHost.deactivateModule(TEST_PLUGIN_ID)
    })

    expect(getProseMirror(pane0)!.editor).toBe(editor0)
    expect(getProseMirror(pane1)!.editor).toBe(editor1)
    expect(editor0.state.selection.anchor).toBe(sel0Before.anchor)
    expect(editor1.state.selection.anchor).toBe(sel1Before.anchor)
    expect(scroller0.scrollTop).toBe(140)
    expect(scroller1.scrollTop).toBe(260)
    expect(pane0.querySelector('[data-testid="test-editor-frame"]')).toBeNull()
    expect(pm0.getAttribute("data-bridge-version")).toBeNull()
    expect(pm0.querySelector("[data-plugin-version]")).toBeNull()

    // 4. Verify pending edits flush with unedited blocks preserved byte-for-byte (`* * *`).
    act(() => flushEditorSerializations())
    const lastPane0 = [...savedByPane].reverse().find((entry) => entry.pane === 0)?.markdown
    const lastPane1 = [...savedByPane].reverse().find((entry) => entry.pane === 1)?.markdown
    expect(lastPane0).toContain("* * *")
    expect(lastPane0).toContain("Second paragraph [pane0-edit]")
    expect(lastPane1).toContain("* * *")
    expect(lastPane1).toContain("Second paragraph [pane1-edit]")

    // 5. Verify independent undo in each pane!
    act(() => {
      markEditorUserIntent(editor0)
      expect(editor0.commands.undo()).toBe(true)
    })
    expect(editor0.getText()).not.toContain("[pane0-edit]")
    // Pane 1 still has its own edit untouched!
    expect(editor1.getText()).toContain("[pane1-edit]")

    act(() => {
      markEditorUserIntent(editor1)
      expect(editor1.commands.undo()).toBe(true)
    })
    expect(editor1.getText()).not.toContain("[pane1-edit]")
  })

  it("defers schema rebuilds and frame DOM moves during IME composition until compositionend", async () => {
    const saved: string[] = []
    const { getByTestId } = render(
      <TwoPaneWorkspaceHarness onSaved={(pane, md) => pane === 0 && saved.push(md)} />,
    )
    const pane0 = getByTestId("pane-0")
    const pm0 = getProseMirror(pane0)!
    const editor0 = pm0.editor

    // Start an IME composition.
    act(() => {
      pm0.dispatchEvent(new Event("compositionstart", { bubbles: true }))
    })

    // Enable a schema-changing plugin WHILE composing.
    await act(async () => {
      moduleHost.registerModule(makeSchemaPlugin("1.0.0"))
      expect(await moduleHost.activateModule(TEST_SCHEMA_PLUGIN_ID, "/vault")).toBe(true)
    })

    // Editor MUST NOT have been rebuilt while composing!
    expect(getProseMirror(pane0)!.editor).toBe(editor0)
    expect(editor0.isDestroyed).toBe(false)
    expect(editor0.schema.nodes.testBadgeBlock).toBeUndefined()

    // Simulate the committed composition edit right before compositionend.
    act(() => {
      markEditorUserIntent(editor0)
      editor0.view.dispatch(editor0.state.tr.insertText("漢字", editor0.state.doc.content.size - 1))
      pm0.dispatchEvent(new Event("compositionend", { bubbles: true }))
    })

    // Now the deferred rebuild runs, preserving the composed text and adding the schema node.
    await waitFor(() => {
      const rebuilt = getProseMirror(pane0)!.editor
      expect(rebuilt).not.toBe(editor0)
      expect(rebuilt.schema.nodes.testBadgeBlock).toBeDefined()
    })
    const rebuilt = getProseMirror(pane0)!.editor
    expect(rebuilt.getText()).toContain("漢字")
    expect(saved[saved.length - 1]).toContain("* * *")
    expect(saved[saved.length - 1]).toContain("Second paragraph漢字")
  })

  it("flushes pending saves, preserves unedited Markdown bytes, and restores selection and scroll across a real schema change", async () => {
    const saved: string[] = []
    const { getByTestId } = render(
      <TwoPaneWorkspaceHarness onSaved={(pane, md) => pane === 0 && saved.push(md)} />,
    )
    const pane0 = getByTestId("pane-0")
    const pm0 = getProseMirror(pane0)!
    const editor0 = pm0.editor
    const scroller0 = getScrollContainer(pane0)!
    scroller0.scrollTop = 185

    // Dirty edit with debounce STILL pending (less than SERIALIZE_DEBOUNCE_MS).
    act(() => {
      markEditorUserIntent(editor0)
      const end = editor0.state.doc.content.size - 1
      editor0.view.dispatch(editor0.state.tr.insertText(" unsaved-draft", end))
      const newEnd = editor0.state.doc.content.size - 1
      editor0.view.dispatch(
        editor0.state.tr.setSelection(TextSelection.create(editor0.state.doc, newEnd - 4, newEnd)),
      )
    })
    expect(saved).toHaveLength(0)
    const selectionBefore = {
      anchor: editor0.state.selection.anchor,
      head: editor0.state.selection.head,
    }

    // Enable schema-changing plugin.
    await act(async () => {
      moduleHost.registerModule(makeSchemaPlugin("1.0.0"))
      expect(await moduleHost.activateModule(TEST_SCHEMA_PLUGIN_ID, "/vault")).toBe(true)
    })

    await waitFor(() => {
      expect(getProseMirror(pane0)!.editor.schema.nodes.testBadgeBlock).toBeDefined()
    })

    // Pending edit was flushed BEFORE rebuild, keeping unedited `* * *` byte-for-byte.
    expect(saved.length).toBeGreaterThan(0)
    expect(saved[saved.length - 1]).toBe(
      "# Title\n\n* * *\n\nFirst paragraph\n\nSecond paragraph unsaved-draft\n",
    )

    const rebuilt = getProseMirror(pane0)!.editor
    expect(rebuilt).not.toBe(editor0)
    expect(rebuilt.state.selection.anchor).toBe(selectionBefore.anchor)
    expect(rebuilt.state.selection.head).toBe(selectionBefore.head)
    expect(scroller0.scrollTop).toBe(185)

    // Wait past debounce window to ensure no spurious rewrite happens.
    await new Promise((resolve) => setTimeout(resolve, SERIALIZE_DEBOUNCE_MS + 30))
    expect(saved[saved.length - 1]).toBe(
      "# Title\n\n* * *\n\nFirst paragraph\n\nSecond paragraph unsaved-draft\n",
    )

    // Disable schema-changing plugin -> rebuilds cleanly back without the node, still keeping exact Markdown.
    await act(async () => {
      await moduleHost.deactivateModule(TEST_SCHEMA_PLUGIN_ID)
    })
    await waitFor(() => {
      expect(getProseMirror(pane0)!.editor.schema.nodes.testBadgeBlock).toBeUndefined()
    })
    expect(getProseMirror(pane0)!.editor.state.selection.anchor).toBe(selectionBefore.anchor)
    expect(scroller0.scrollTop).toBe(185)
  })

  it("preserves reversed selection direction, repeated-word caret position, and NodeSelection across a schema rebuild", async () => {
    const repeatedMarkdown =
      "# Title\n\nParagraph repeated word\n\nParagraph repeated word\n\n![pic](a.png)\n"
    const { getByTestId } = render(<TwoPaneWorkspaceHarness initialMarkdown={repeatedMarkdown} />)
    const pane0 = getByTestId("pane-0")
    const editor0 = getProseMirror(pane0)!.editor

    // Find the second occurrence of "repeated" and select backwards (anchor > head).
    const fullText = editor0.state.doc.textBetween(0, editor0.state.doc.content.size, "\n")
    expect(fullText.indexOf("repeated")).toBeLessThan(fullText.lastIndexOf("repeated"))
    let secondRepeatedPos = -1
    editor0.state.doc.descendants((node, pos) => {
      if (node.isText && node.text?.includes("repeated")) {
        secondRepeatedPos = pos + node.text.indexOf("repeated")
      }
    })
    expect(secondRepeatedPos).toBeGreaterThan(0)
    const revAnchor = secondRepeatedPos + "repeated".length
    const revHead = secondRepeatedPos
    act(() => {
      editor0.view.dispatch(
        editor0.state.tr.setSelection(TextSelection.create(editor0.state.doc, revAnchor, revHead)),
      )
    })

    await act(async () => {
      moduleHost.registerModule(makeSchemaPlugin("1.0.0"))
      expect(await moduleHost.activateModule(TEST_SCHEMA_PLUGIN_ID, "/vault")).toBe(true)
    })
    await waitFor(() => {
      expect(getProseMirror(pane0)!.editor.schema.nodes.testBadgeBlock).toBeDefined()
    })
    const rebuilt1 = getProseMirror(pane0)!.editor
    expect(rebuilt1.state.selection.anchor).toBe(revAnchor)
    expect(rebuilt1.state.selection.head).toBe(revHead)
    expect(rebuilt1.state.selection.anchor).toBeGreaterThan(rebuilt1.state.selection.head)

    // Select the image node as a NodeSelection and disable the schema plugin to rebuild again.
    let imagePos = -1
    rebuilt1.state.doc.descendants((node, pos) => {
      if (node.type.name === "image") imagePos = pos
    })
    expect(imagePos).toBeGreaterThanOrEqual(0)
    act(() => {
      rebuilt1.view.dispatch(
        rebuilt1.state.tr.setSelection(NodeSelection.create(rebuilt1.state.doc, imagePos)),
      )
    })

    await act(async () => {
      await moduleHost.deactivateModule(TEST_SCHEMA_PLUGIN_ID)
    })
    await waitFor(() => {
      expect(getProseMirror(pane0)!.editor.schema.nodes.testBadgeBlock).toBeUndefined()
    })
    const rebuilt2 = getProseMirror(pane0)!.editor
    expect(rebuilt2.state.selection).toBeInstanceOf(NodeSelection)
    expect(rebuilt2.state.selection.from).toBe(imagePos)
  })

  it("exposes outer host contexts instead of defaults during initial mount before a NoteProvider publishes", async () => {
    function PassthroughProvider({ children }: NoteProviderProps) {
      return <>{children}</>
    }
    moduleHost.registerModule({
      manifest: {
        formatVersion: 1,
        id: TEST_PLUGIN_ID,
        name: "Passthrough",
        version: "1.0.0",
        publisher: "Test",
        kind: "community",
        minAppVersion: "0.1.5",
        permissions: [],
      },
      activate(api) {
        api.editorExtensions.register({ id: "pass", NoteProvider: PassthroughProvider })
      },
    })
    await act(async () => {
      expect(await moduleHost.activateModule(TEST_PLUGIN_ID, "/vault")).toBe(true)
    })

    const observedDossier: boolean[] = []
    const observedHint: Array<string | undefined> = []
    function Probe() {
      const dossier = React.useContext(NotePagesDossierContext)
      const hints = React.useContext(HeadingHintsContext)
      observedDossier.push(dossier)
      observedHint.push(hints?.get("Title"))
      return null
    }
    function Mount() {
      const Stable = useEditorExtensions()[0].NoteProvider!
      return (
        <NotePagesDossierContext.Provider value={true}>
          <HeadingHintsContext.Provider value={new Map([["Title", "outer-hint"]])}>
            <Stable noteId={null}>
              <Probe />
            </Stable>
          </HeadingHintsContext.Provider>
        </NotePagesDossierContext.Provider>
      )
    }
    render(<Mount />)
    expect(observedDossier.every((value) => value === true)).toBe(true)
    expect(observedHint.every((value) => value === "outer-hint")).toBe(true)
  })

  it("keeps local undo history in a pane when another pane's edit on a different block syncs in", async () => {
    const initial = "# Title\n\n* * *\n\nFirst paragraph\n\nSecond paragraph\n"
    let updateDoc0!: (next: string) => void
    function SinglePaneSync() {
      const [doc, setDoc] = React.useState<Document>({
        id: "note-sync",
        title: "Sync Note",
        content: initial,
        source: initial,
        modified: "0",
        wordCount: 5,
        path: "/vault/Sync Note.md",
      })
      updateDoc0 = (next) => setDoc((prev) => ({ ...prev, content: next, source: next }))
      return (
        <div data-testid="pane-sync">
          <DocumentEditor document={doc} viewMode="live" onContentChange={updateDoc0} />
        </div>
      )
    }

    const { getByTestId } = render(<SinglePaneSync />)
    const editor = getProseMirror(getByTestId("pane-sync"))!.editor

    // Local edit in the first paragraph.
    let firstEnd = -1
    editor.state.doc.descendants((node, pos) => {
      if (node.isTextblock && node.textContent === "First paragraph") {
        firstEnd = pos + 1 + node.content.size
      }
    })
    expect(firstEnd).toBeGreaterThan(0)
    act(() => {
      markEditorUserIntent(editor)
      editor.view.dispatch(editor.state.tr.insertText(" P0", firstEnd))
    })
    expect(editor.getText()).toContain("First paragraph P0")

    // External sync from another pane carrying both our saved P0 (now with round-tripped source)
    // and an edit P1 in a separate paragraph.
    act(() => {
      updateDoc0("# Title\n\n* * *\n\nFirst paragraph P0\n\nSecond paragraph P1\n")
    })
    expect(editor.getText()).toContain("Second paragraph P1")

    // External sync of P1 being undone.
    act(() => {
      updateDoc0("# Title\n\n* * *\n\nFirst paragraph P0\n\nSecond paragraph\n")
    })
    expect(editor.getText()).not.toContain("Second paragraph P1")

    // Local undo still reverts P0 cleanly without resurrecting P1!
    act(() => {
      markEditorUserIntent(editor)
      expect(editor.commands.undo()).toBe(true)
    })
    expect(editor.getText()).not.toContain("First paragraph P0")
    expect(editor.getText()).not.toContain("Second paragraph P1")
    expect(editor.getText()).toContain("First paragraph")
    expect(editor.getText()).toContain("Second paragraph")
  })

  it("preserves exact external spelling-only changes (*em* -> _em_) while keeping local undo on an intervening edited block", () => {
    const initial = "# Title\n\n*em* word\n\n* * *\n\nMiddle block\n\nTail block\n"
    const saved: string[] = []
    let updateDoc!: (next: string) => void
    function Pane() {
      const [doc, setDoc] = React.useState<Document>({
        id: "note-spelling",
        title: "Spelling Note",
        content: initial,
        source: initial,
        modified: "0",
        wordCount: 8,
        path: "/vault/Spelling Note.md",
      })
      updateDoc = (next) => setDoc((prev) => ({ ...prev, content: next, source: next }))
      return (
        <div data-testid="pane-spelling">
          <DocumentEditor
            document={doc}
            viewMode="live"
            onContentChange={(next) => {
              saved.push(next)
              updateDoc(next)
            }}
          />
        </div>
      )
    }

    const { getByTestId } = render(<Pane />)
    const editor = getProseMirror(getByTestId("pane-spelling"))!.editor

    // Local edit in Middle block (between *em* word and Tail block).
    let middleEnd = -1
    editor.state.doc.descendants((node, pos) => {
      if (node.isTextblock && node.textContent === "Middle block") {
        middleEnd = pos + 1 + node.content.size
      }
    })
    expect(middleEnd).toBeGreaterThan(0)
    act(() => {
      markEditorUserIntent(editor)
      editor.view.dispatch(editor.state.tr.insertText(" local", middleEnd))
    })
    expect(editor.getText()).toContain("Middle block local")

    // External update changes *em* -> _em_ in block 1 AND edits Tail block (block 4),
    // with our Middle block local edit sitting between them.
    act(() => {
      updateDoc("# Title\n\n_em_ word\n\n* * *\n\nMiddle block local\n\nTail block remote\n")
    })
    expect(editor.getText()).toContain("Tail block remote")

    // Local undo still reverts only Middle block local, keeping _em_ word, * * *, and Tail block remote.
    act(() => {
      markEditorUserIntent(editor)
      expect(editor.commands.undo()).toBe(true)
      flushEditorSerializations()
    })
    expect(editor.getText()).not.toContain("Middle block local")
    expect(editor.getText()).toContain("Tail block remote")
    expect(saved[saved.length - 1]).toBe(
      "# Title\n\n_em_ word\n\n* * *\n\nMiddle block\n\nTail block remote\n",
    )
  })

  it("preserves SourceEditor (CodeMirror) identity, selection, and undo when NoteProvider/EditorFrame plugin toggles", async () => {
    const { getByTestId } = render(<TwoPaneWorkspaceHarness paneModes={["source", "live"]} />)
    const pane0 = getByTestId("pane-0")
    await waitFor(() => expect(pane0.querySelector(".cm-editor")).not.toBeNull())
    const cmDom = pane0.querySelector<HTMLElement>(".cm-editor")!
    const cmView = EditorView.findFromDOM(cmDom)!
    expect(cmView).not.toBeNull()

    act(() => {
      cmView.dispatch({
        changes: { from: cmView.state.doc.length, insert: "source-edit" },
        selection: { anchor: 5, head: 10 },
      })
    })

    await act(async () => {
      moduleHost.registerModule(makeNonSchemaPlugin("1.0.0"))
      expect(await moduleHost.activateModule(TEST_PLUGIN_ID, "/vault")).toBe(true)
    })

    expect(pane0.querySelector(".cm-editor")).toBe(cmDom)
    expect(EditorView.findFromDOM(pane0.querySelector(".cm-editor")!)).toBe(cmView)
    expect(cmView.state.selection.main.anchor).toBe(5)
    expect(cmView.state.selection.main.head).toBe(10)

    await act(async () => {
      await moduleHost.deactivateModule(TEST_PLUGIN_ID)
    })

    expect(pane0.querySelector(".cm-editor")).toBe(cmDom)
    expect(cmView.state.selection.main.anchor).toBe(5)
    expect(cmView.state.selection.main.head).toBe(10)
  })

  it("defers EditorFrame mount and runtime plugin reconfiguration during IME composition until compositionend", async () => {
    const { getByTestId } = render(<TwoPaneWorkspaceHarness />)
    const pane0 = getByTestId("pane-0")
    const pm0 = getProseMirror(pane0)!
    const editor0 = pm0.editor

    // Start IME composition.
    act(() => {
      pm0.dispatchEvent(new Event("compositionstart", { bubbles: true }))
    })

    // Enable non-schema plugin (EditorFrame + runtime ProseMirror plugin) DURING composition.
    await act(async () => {
      moduleHost.registerModule(makeNonSchemaPlugin("1.0.0"))
      expect(await moduleHost.activateModule(TEST_PLUGIN_ID, "/vault")).toBe(true)
    })

    // Neither EditorFrame nor runtime plugin decoration should interrupt active composition!
    expect(pane0.querySelector('[data-testid="test-editor-frame"]')).toBeNull()
    expect(pm0.querySelector('[data-plugin-version="1.0.0"]')).toBeNull()
    expect(getProseMirror(pane0)!.editor).toBe(editor0)

    // Finish IME composition with committed text.
    act(() => {
      markEditorUserIntent(editor0)
      editor0.view.dispatch(editor0.state.tr.insertText("かな", editor0.state.doc.content.size - 1))
      pm0.dispatchEvent(new Event("compositionend", { bubbles: true }))
    })

    await waitFor(() => {
      expect(pane0.querySelector('[data-frame-version="1.0.0"]')).not.toBeNull()
      expect(pm0.querySelector('[data-plugin-version="1.0.0"]')).not.toBeNull()
    })
    // Same editor instance, composed text intact, undo still works!
    expect(getProseMirror(pane0)!.editor).toBe(editor0)
    expect(editor0.getText()).toContain("かな")
    act(() => {
      markEditorUserIntent(editor0)
      expect(editor0.commands.undo()).toBe(true)
    })
    expect(editor0.getText()).not.toContain("かな")
  })

  it("applies a plugin after the focus left the note in the middle of a word", async () => {
    const { getByTestId } = render(<TwoPaneWorkspaceHarness />)
    const pane0 = getByTestId("pane-0")
    const pm0 = getProseMirror(pane0)!
    const settings = document.createElement("input")
    document.body.append(settings)
    try {
      act(() => {
        pm0.focus()
        pm0.dispatchEvent(new Event("compositionstart", { bubbles: true }))
      })
      expect(pm0.editor.view.composing).toBe(true)
      // WebKit on a Mac keeps the word, but the editor never hears that the composition ended.
      act(() => settings.focus())

      await act(async () => {
        moduleHost.registerModule(makeNonSchemaPlugin("1.0.0"))
        moduleHost.registerModule(makeSchemaPlugin("1.0.0"))
        expect(await moduleHost.activateModule(TEST_PLUGIN_ID, "/vault")).toBe(true)
        expect(await moduleHost.activateModule(TEST_SCHEMA_PLUGIN_ID, "/vault")).toBe(true)
      })

      await waitFor(() => {
        expect(pane0.querySelector('[data-frame-version="1.0.0"]')).not.toBeNull()
        expect(pane0.querySelector('[data-plugin-version="1.0.0"]')).not.toBeNull()
        expect(getProseMirror(pane0)!.editor.schema.nodes.testBadgeBlock).toBeDefined()
      })
    } finally {
      settings.remove()
    }
  })

  it("keeps the editor until the key that ended a composition has arrived", async () => {
    const { getByTestId } = render(<TwoPaneWorkspaceHarness />)
    const pane0 = getByTestId("pane-0")
    const pm0 = getProseMirror(pane0)!
    const editor0 = pm0.editor
    act(() => {
      pm0.dispatchEvent(new Event("compositionstart", { bubbles: true }))
    })
    await act(async () => {
      moduleHost.registerModule(makeSchemaPlugin("1.0.0"))
      expect(await moduleHost.activateModule(TEST_SCHEMA_PLUGIN_ID, "/vault")).toBe(true)
    })
    act(() => {
      pm0.dispatchEvent(new Event("compositionend", { bubbles: true }))
    })
    // WebKit sends the Enter that accepted the word after compositionend, in a task of its own.
    // Only the editor that saw the composition knows that this Enter is not a new line.
    await act(() => new Promise((resolve) => setTimeout(resolve, 30)))
    expect(getProseMirror(pane0)!.editor).toBe(editor0)

    await waitFor(() => expect(getProseMirror(pane0)!.editor).not.toBe(editor0))
  })

  it("bridges NoteTrail private context and HeadingHintsContext and preserves exact Markdown across reload, disable, and restart", async () => {
    const trailCtx = React.createContext("none")
    const saved: string[] = []
    const noteWithEmptyHeading = "# EmptyHeading\n\n## Content\n\n* * *\n\nSecond paragraph\n"
    const { getByTestId, unmount } = render(
      <TwoPaneWorkspaceHarness
        initialMarkdown={noteWithEmptyHeading}
        onSaved={(pane, md) => pane === 0 && saved.push(md)}
      />,
    )
    const pane0 = getByTestId("pane-0")
    const editor0 = getProseMirror(pane0)!.editor

    const makeTrailPlugin = (version: string): ModuleDefinition => {
      function TrailProvider({ children }: NoteProviderProps) {
        return (
          <trailCtx.Provider value={`trail-${version}`}>
            <HeadingHintsContext.Provider value={new Map([["EmptyHeading", `hint-${version}`]])}>
              {children}
            </HeadingHintsContext.Provider>
          </trailCtx.Provider>
        )
      }
      function CustomTrail({ folderCrumbs, render: renderBar }: NoteTrailProps) {
        const ctxVal = React.useContext(trailCtx)
        return (
          <div data-testid="custom-trail" data-trail-ctx={ctxVal}>
            {renderBar(folderCrumbs)}
          </div>
        )
      }
      return {
        manifest: {
          formatVersion: 1,
          id: TEST_PLUGIN_ID,
          name: "Trail Plugin",
          version,
          publisher: "Test",
          kind: "community",
          minAppVersion: "0.1.5",
          permissions: [],
        },
        activate(api) {
          api.editorExtensions.register({
            id: "trail-ext",
            NoteProvider: TrailProvider,
            NoteTrail: CustomTrail,
          })
        },
      }
    }

    // Dirty edit before enabling plugin.
    act(() => {
      markEditorUserIntent(editor0)
      editor0.view.dispatch(
        editor0.state.tr.insertText(" persisted", editor0.state.doc.content.size - 1),
      )
    })

    await act(async () => {
      moduleHost.registerModule(makeTrailPlugin("1.0.0"))
      expect(await moduleHost.activateModule(TEST_PLUGIN_ID, "/vault")).toBe(true)
    })

    // Editor identity kept, NoteTrail receives private context, HeadingHints bridged into ProseMirror.
    expect(getProseMirror(pane0)!.editor).toBe(editor0)
    expect(
      pane0.querySelector('[data-testid="custom-trail"]')?.getAttribute("data-trail-ctx"),
    ).toBe("trail-1.0.0")
    expect(pane0.querySelector(".amby-heading-hint")?.textContent).toBe("hint-1.0.0")

    // Dev reload to 2.0.0, then disable.
    await act(async () => {
      await moduleHost.deactivateModule(TEST_PLUGIN_ID)
      moduleHost.registerModule(makeTrailPlugin("2.0.0"))
      expect(await moduleHost.activateModule(TEST_PLUGIN_ID, "/vault")).toBe(true)
    })
    expect(getProseMirror(pane0)!.editor).toBe(editor0)
    expect(
      pane0.querySelector('[data-testid="custom-trail"]')?.getAttribute("data-trail-ctx"),
    ).toBe("trail-2.0.0")
    expect(pane0.querySelector(".amby-heading-hint")?.textContent).toBe("hint-2.0.0")

    await act(async () => {
      await moduleHost.deactivateModule(TEST_PLUGIN_ID)
    })
    expect(getProseMirror(pane0)!.editor).toBe(editor0)
    expect(pane0.querySelector('[data-testid="custom-trail"]')).toBeNull()
    expect(pane0.querySelector(".amby-heading-hint")).toBeNull()

    // Flush and simulate restart (unmount and remount with persisted Markdown).
    act(() => flushEditorSerializations())
    const persistedMarkdown = saved[saved.length - 1]
    expect(persistedMarkdown).toBe(
      "# EmptyHeading\n\n## Content\n\n* * *\n\nSecond paragraph persisted\n",
    )
    unmount()

    const restartedSaved: string[] = []
    const restarted = render(
      <TwoPaneWorkspaceHarness
        initialMarkdown={persistedMarkdown}
        onSaved={(pane, md) => pane === 0 && restartedSaved.push(md)}
      />,
    )
    const ed2 = getProseMirror(restarted.getByTestId("pane-0"))!.editor
    expect(ed2.getText()).toContain("Second paragraph persisted")
    act(() => {
      markEditorUserIntent(ed2)
      ed2.view.dispatch(ed2.state.tr.insertText(" after-restart", ed2.state.doc.content.size - 1))
      flushEditorSerializations()
    })
    expect(restartedSaved[restartedSaved.length - 1]).toBe(
      "# EmptyHeading\n\n## Content\n\n* * *\n\nSecond paragraph persisted after-restart\n",
    )
  })

  describe("plugin shortcuts keep their precedence over the built-in editor", () => {
    const enterCalls: string[] = []
    const makeEnterPlugin = (version: string): ModuleDefinition => ({
      manifest: {
        formatVersion: 1,
        id: TEST_PLUGIN_ID,
        name: "Enter Plugin",
        version,
        publisher: "Test",
        kind: "community",
        minAppVersion: "0.1.5",
        permissions: [],
      },
      activate(api) {
        api.editorExtensions.register({
          id: "enter-ext",
          tiptapExtensions: [
            Extension.create({
              name: "pluginEnter",
              addKeyboardShortcuts() {
                return {
                  Enter: () => {
                    enterCalls.push(version)
                    return true
                  },
                }
              },
            }),
          ],
        })
      },
    })
    const pressEnter = (editor: Editor) => {
      const event = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })
      return Boolean(
        editor.view.someProp("handleKeyDown", (handler) => handler(editor.view, event)),
      )
    }
    const paragraphs = (editor: Editor) => editor.state.doc.childCount

    beforeEach(() => {
      enterCalls.length = 0
    })

    it("lets a plugin Enter shortcut win when the plugin was active at mount", async () => {
      await act(async () => {
        moduleHost.registerModule(makeEnterPlugin("1.0.0"))
        expect(await moduleHost.activateModule(TEST_PLUGIN_ID, "/vault")).toBe(true)
      })
      const { getByTestId } = render(<TwoPaneWorkspaceHarness />)
      const editor = getProseMirror(getByTestId("pane-0"))!.editor
      await act(async () => {})
      const children = paragraphs(editor)
      act(() => {
        editor.commands.focus("end")
        expect(pressEnter(editor)).toBe(true)
      })
      expect(enterCalls).toEqual(["1.0.0"])
      expect(paragraphs(editor)).toBe(children)
    })

    it("lets a plugin Enter shortcut win when enabled later, and after a reload", async () => {
      const { getByTestId } = render(<TwoPaneWorkspaceHarness />)
      const editor = getProseMirror(getByTestId("pane-0"))!.editor
      const children = paragraphs(editor)
      await act(async () => {
        moduleHost.registerModule(makeEnterPlugin("1.0.0"))
        expect(await moduleHost.activateModule(TEST_PLUGIN_ID, "/vault")).toBe(true)
      })
      act(() => {
        editor.commands.focus("end")
        expect(pressEnter(editor)).toBe(true)
      })
      expect(enterCalls).toEqual(["1.0.0"])

      await act(async () => {
        await moduleHost.deactivateModule(TEST_PLUGIN_ID)
        moduleHost.registerModule(makeEnterPlugin("2.0.0"))
        expect(await moduleHost.activateModule(TEST_PLUGIN_ID, "/vault")).toBe(true)
      })
      act(() => {
        expect(pressEnter(editor)).toBe(true)
      })
      expect(enterCalls).toEqual(["1.0.0", "2.0.0"])
      expect(paragraphs(editor)).toBe(children)

      // Disabled: the built-in Enter splits the block again.
      await act(async () => {
        await moduleHost.deactivateModule(TEST_PLUGIN_ID)
      })
      act(() => {
        expect(pressEnter(editor)).toBe(true)
      })
      expect(enterCalls).toEqual(["1.0.0", "2.0.0"])
      expect(paragraphs(editor)).toBe(children + 1)
    })
  })

  describe("contexts of the editor tree stay visible to plugin UI", () => {
    const FrameContext = React.createContext("none")
    const makeContextPlugin = (withFrame = true): ModuleDefinition => {
      function ContextFrame({ children }: EditorFrameProps) {
        const ref = React.useRef<HTMLDivElement>(null)
        const surface = React.useContext(WorkspaceSurfacePortalContext)
        const slot = React.useContext(NotePagesSlotContext)
        React.useEffect(() => {
          const element = ref.current
          if (!element) return
          element.dataset.surfaceOk = String(
            Boolean(surface?.surfaceElement) &&
              element.closest(".amby-workspace-surface") === surface!.surfaceElement,
          )
          element.dataset.slotOk = String(
            Boolean(slot) && slot!.closest("[data-pane-id], [data-testid^=pane-]") !== null,
          )
        })
        return (
          <FrameContext.Provider value="from-frame">
            <div ref={ref} data-testid="ctx-frame">
              {children}
            </div>
          </FrameContext.Provider>
        )
      }
      function ContextBridge({ editor }: { editor: Editor }) {
        const frameValue = React.useContext(FrameContext)
        const surface = React.useContext(WorkspaceSurfacePortalContext)
        const slot = React.useContext(NotePagesSlotContext)
        React.useEffect(() => {
          const dom = editor.view.dom
          dom.setAttribute("data-bridge-frame-ctx", frameValue)
          dom.setAttribute(
            "data-bridge-surface-ok",
            String(
              Boolean(surface?.surfaceElement) &&
                dom.closest(".amby-workspace-surface") === surface!.surfaceElement,
            ),
          )
          dom.setAttribute("data-bridge-slot-ok", String(Boolean(slot)))
        })
        return null
      }
      return {
        manifest: {
          formatVersion: 1,
          id: TEST_PLUGIN_ID,
          name: "Context Plugin",
          version: "1.0.0",
          publisher: "Test",
          kind: "community",
          minAppVersion: "0.1.5",
          permissions: [],
        },
        activate(api) {
          api.editorExtensions.register({
            id: "ctx-ext",
            ...(withFrame ? { EditorFrame: ContextFrame } : {}),
            TiptapPluginBridge: ContextBridge,
          })
        },
      }
    }

    it("shows a bridge the contexts its frame provides to the editor and the surface contexts, with and without a frame", async () => {
      const { getByTestId } = render(<TwoPaneWorkspaceHarness />)
      const pane0 = getByTestId("pane-0")
      const pm0 = getProseMirror(pane0)!
      await act(async () => {
        moduleHost.registerModule(makeContextPlugin())
        expect(await moduleHost.activateModule(TEST_PLUGIN_ID, "/vault")).toBe(true)
      })
      await waitFor(() => {
        const frame = pane0.querySelector<HTMLElement>('[data-testid="ctx-frame"]')
        expect(frame).not.toBeNull()
        // The frame sees the surface contexts of the document editor.
        expect(frame!.dataset.surfaceOk).toBe("true")
        expect(frame!.dataset.slotOk).toBe("true")
        // The bridge sees what the frame provides to the editor, and the same surface contexts.
        expect(pm0.getAttribute("data-bridge-frame-ctx")).toBe("from-frame")
        expect(pm0.getAttribute("data-bridge-surface-ok")).toBe("true")
        expect(pm0.getAttribute("data-bridge-slot-ok")).toBe("true")
      })
    })

    it("shows a bridge the surface contexts when the plugin has no frame, and keeps it across a frame appearing", async () => {
      const { getByTestId } = render(<TwoPaneWorkspaceHarness />)
      const pane0 = getByTestId("pane-0")
      const pm0 = getProseMirror(pane0)!
      await act(async () => {
        moduleHost.registerModule(makeContextPlugin(false))
        expect(await moduleHost.activateModule(TEST_PLUGIN_ID, "/vault")).toBe(true)
      })
      await waitFor(() => {
        expect(pm0.getAttribute("data-bridge-surface-ok")).toBe("true")
        expect(pm0.getAttribute("data-bridge-slot-ok")).toBe("true")
      })
      expect(pm0.getAttribute("data-bridge-frame-ctx")).toBe("none")
      expect(pane0.querySelector('[data-testid="ctx-frame"]')).toBeNull()

      await act(async () => {
        await moduleHost.deactivateModule(TEST_PLUGIN_ID)
        moduleHost.registerModule(makeContextPlugin(true))
        expect(await moduleHost.activateModule(TEST_PLUGIN_ID, "/vault")).toBe(true)
      })
      await waitFor(() => {
        expect(pm0.getAttribute("data-bridge-frame-ctx")).toBe("from-frame")
      })
      expect(getProseMirror(pane0)).toBe(pm0)
    })
  })
})
