import * as React from "react"
import { useEditorExtensions } from "@/lib/modules/host"
import { getManagedEditorFrameRegistry } from "@/lib/modules/host/plugin-contributions"
import { useDocStore } from "../use-doc-store"
import type { DocumentEditorProps } from "../document-editor"
import type { HeaderTab } from "../header-tabs"
import type { EditorViewSession } from "../editor/editor-view-session"
import { EditorTabKeyContext } from "../tiptap/editor-serialization-lifecycle"
// Eager on purpose: see the module's comment (the editor chunk below is lazy).
import "../editor/register-host-editor-contexts"
import {
  type DocumentEditorRetention,
  prepareMarkdownEditorEviction,
} from "./document-editor-retention"

// Keep those libraries out of the startup path until a document is rendered.
export const DocumentEditor = React.lazy(() =>
  import("../document-editor").then((m) => ({ default: m.DocumentEditor })),
)
const MemoizedDocumentEditor = React.memo(DocumentEditor)

interface CachedDocumentEditorProps {
  editorProps: DocumentEditorProps
  visible: boolean
  isFocusMode: boolean
  hideNavigation: boolean
  focusTabs: HeaderTab[]
  activeTabKey?: string
  onFocusTabChange?: (key: string) => void
  focusFavorites?: Set<string>
  onFocusToggleFavorite?: (id: string) => void
  onFocusCloseAllTabs?: () => void
  onToggleFocusMode: () => void
}

/**
 * Mounted hidden tabs keep their editor state, but should not rerender when unrelated
 * workspace state changes. They receive fresh props as soon as they become
 * visible again.
 */
const CachedDocumentEditor = React.memo(
  function CachedDocumentEditor({
    editorProps,
    visible,
    isFocusMode,
    hideNavigation,
    focusTabs,
    activeTabKey,
    onFocusTabChange,
    focusFavorites,
    onFocusToggleFavorite,
    onFocusCloseAllTabs,
    onToggleFocusMode,
  }: CachedDocumentEditorProps) {
    const editorRootRef = React.useRef<HTMLDivElement>(null)
    const controlsRef = React.useRef({
      isFocusMode,
      hideNavigation,
      focusTabs,
      activeTabKey,
      onFocusTabChange,
      focusFavorites,
      onFocusToggleFavorite,
      onFocusCloseAllTabs,
      onToggleFocusMode,
    })
    // A pane that is being hidden keeps the last visible editor controls. The
    // wrapper still updates its visibility and scroll restoration, while the
    // expensive editor subtree can bail out through React.memo.
    if (visible) {
      controlsRef.current = {
        isFocusMode,
        hideNavigation,
        focusTabs,
        activeTabKey,
        onFocusTabChange,
        focusFavorites,
        onFocusToggleFavorite,
        onFocusCloseAllTabs,
        onToggleFocusMode,
      }
    }
    const controls = controlsRef.current

    // A hidden pane stays mounted and keeps its own scroll offset, so the saved position is
    // applied only the first time a document is shown here. Re-applying it on every return to
    // the tab used a position captured when the pane was created and jumped back to the top.
    const restoredKeyRef = React.useRef<string | undefined>(undefined)
    React.useLayoutEffect(() => {
      if (!visible) return
      const key = editorProps.scrollPositionKey ?? ""
      if (restoredKeyRef.current === key) return
      restoredKeyRef.current = key
      const top = Math.max(0, editorProps.scrollPosition ?? 0)
      const restore = () => {
        const element = editorRootRef.current?.querySelector<HTMLElement>(".amby-editor-scroll")
        if (element) element.scrollTop = top
      }
      restore()
      const frame = requestAnimationFrame(restore)
      return () => cancelAnimationFrame(frame)
    }, [editorProps.scrollPosition, editorProps.scrollPositionKey, visible])

    const editorExtensionContributions = useEditorExtensions()
    const noteProviders = React.useMemo(
      () =>
        editorExtensionContributions.flatMap((contribution) =>
          contribution.NoteProvider
            ? [{ id: contribution.id, Component: contribution.NoteProvider }]
            : [],
        ),
      [editorExtensionContributions],
    )

    const editorNode = (
      <MemoizedDocumentEditor
        key={editorProps.document?.id ?? "none"}
        {...editorProps}
        isFocusMode={controls.isFocusMode}
        isLocked={editorProps.isLocked}
        hideNavigation={controls.hideNavigation}
        focusTabs={controls.focusTabs}
        activeTabKey={controls.activeTabKey}
        onFocusTabChange={controls.onFocusTabChange}
        focusFavorites={controls.focusFavorites}
        onFocusToggleFavorite={controls.onFocusToggleFavorite}
        onFocusCloseAllTabs={controls.onFocusCloseAllTabs}
        onToggleFocusMode={controls.onToggleFocusMode}
      />
    )

    const managedRegistryGetter = getManagedEditorFrameRegistry(editorProps.editorFrame)
    const hasEditorFrame = managedRegistryGetter
      ? Boolean(managedRegistryGetter()?.getEditorFrames().length)
      : Boolean(editorProps.editorFrame)
    const noteIdForProviders = hasEditorFrame ? (editorProps.document?.id ?? null) : null
    const wrappedEditor = noteProviders.reduceRight<React.ReactNode>(
      (acc, { id, Component }) => (
        <Component key={id} noteId={noteIdForProviders}>
          {acc}
        </Component>
      ),
      editorNode,
    )

    return (
      <div ref={editorRootRef} className="flex min-h-0 min-w-0 flex-1">
        {wrappedEditor}
      </div>
    )
  },
  (previous, next) => {
    if (!next.visible) return true
    if (!previous.visible) return false
    return (
      previous.editorProps === next.editorProps &&
      previous.isFocusMode === next.isFocusMode &&
      previous.hideNavigation === next.hideNavigation &&
      previous.focusTabs === next.focusTabs &&
      previous.activeTabKey === next.activeTabKey &&
      previous.focusFavorites === next.focusFavorites &&
      previous.onFocusTabChange === next.onFocusTabChange &&
      previous.onFocusToggleFavorite === next.onFocusToggleFavorite &&
      previous.onFocusCloseAllTabs === next.onFocusCloseAllTabs &&
      previous.onToggleFocusMode === next.onToggleFocusMode
    )
  },
)

export const ConnectedCachedDocumentEditor = React.memo(function ConnectedCachedDocumentEditor({
  editorProps,
  retention,
  generation,
  markdownTab,
  documentId,
  tabKey,
  ...props
}: CachedDocumentEditorProps & {
  retention: DocumentEditorRetention
  generation: number
  markdownTab: boolean
  documentId: string
  tabKey: string
}) {
  const [retained, setRetained] = React.useState(false)
  const [session] = React.useState<EditorViewSession>(() => ({}))
  const visitedOtherLayer = React.useRef(false)
  const { visible } = props
  const evict = React.useCallback(() => {
    if (!prepareMarkdownEditorEviction(documentId, generation, session)) return false
    setRetained(false)
    return true
  }, [documentId, generation, session])

  React.useLayoutEffect(() => () => retention.remove(evict), [retention, evict])
  React.useLayoutEffect(() => {
    if (!markdownTab) return
    if (visible) {
      setRetained(true)
      // Other layers own separate views and save lifecycles. Keep their existing lifetime.
      if (editorProps.activeLayer && editorProps.activeLayer !== "editor") {
        visitedOtherLayer.current = true
        retention.remove(evict)
      } else if (!visitedOtherLayer.current) {
        retention.show(evict)
      }
    } else {
      retention.hide(evict)
    }
    retention.schedulePrune()
  }, [editorProps.activeLayer, evict, markdownTab, retention, visible])

  const document = useDocStore((state) =>
    !markdownTab || retained || visible ? (state.openDocs[documentId] ?? null) : null,
  )
  const connectedProps = React.useMemo(
    () => ({ ...editorProps, document: document ?? editorProps.document, viewSession: session }),
    [document, editorProps, session],
  )
  if (markdownTab && !visible && !retained) return null
  return (
    <EditorTabKeyContext.Provider value={tabKey}>
      <CachedDocumentEditor editorProps={connectedProps} {...props} />
    </EditorTabKeyContext.Provider>
  )
})
