// @vitest-environment happy-dom
import { renderHook } from "@testing-library/react"
import { beforeEach, expect, it } from "vitest"
import "@/lib/i18n"
import { mountUnwrittenEditor } from "../tiptap/unwritten-editor.test-support"
import { flushEditorSerializations } from "../tiptap/editor-serialization-lifecycle"
import { useDocStore } from "../use-doc-store"
import { useVaultStore } from "../use-vault-store"
import { usePaneEditorProps } from "./use-pane-editor-props"

beforeEach(() => {
  useDocStore.setState({ openDocs: {}, unsavedFileIds: new Set(), externalConflicts: {} })
  useVaultStore.setState({ generation: 1 })
})

it("does not call a note saved while a pane holds text it could not write (D17)", () => {
  // The callback needs none of the workspace the rest of the props come from.
  const params = {
    treeItemById: new Map(),
    databases: [],
    primaryLayers: {},
    activeLayers: {},
    contentWidths: {},
    iconOverrides: {},
    linkedLayersByDoc: {},
    openCanvases: {},
    openSketches: {},
    displayTreeItems: [],
  } as unknown as Parameters<typeof usePaneEditorProps>[0]
  const { result } = renderHook(() => usePaneEditorProps(params))
  const clean = () => result.current.paneEditorProps(null).onContentClean("n1")
  const editor = mountUnwrittenEditor("n1", "typed")
  try {
    flushEditorSerializations()
    clean()
    expect(useDocStore.getState().unsavedFileIds.has("n1")).toBe(true)
  } finally {
    editor.dispose()
  }
  clean()
  expect(useDocStore.getState().unsavedFileIds.has("n1")).toBe(false)
})
