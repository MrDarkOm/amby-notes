/* eslint-disable react-refresh/only-export-components -- host module mixes helpers with NoteProviderFrameOutlet */
import { getExtensionField, type AnyExtension, type Node, type NodeConfig } from "@tiptap/core"
import type { ReactRenderer } from "@tiptap/react"
import * as React from "react"
import { createElement, type ComponentType, type ReactNode } from "react"
import { createPortal } from "react-dom"
import type { EditorFrameProps, NoteTrailProps } from "./editor-types"
import { PluginRoot, PluginScopeProvider } from "./plugin-root"
import type { EditorExtensionRegistry } from "./registries"
import type {
  DocumentEditorContribution,
  EditorExtensionContribution,
  NoteProviderProps,
  TabKindContribution,
} from "./sdk"

export const STABLE_EDITOR_HOST_CONTRIBUTION_ID = "__amby_stable_editor_host__"

export interface HostEditorContexts {
  HeadingHintsContext: React.Context<ReadonlyMap<string, string> | null>
  NotePageAboveContext: React.Context<((title: string | null) => ReactNode) | null>
  NotePagesDossierContext: React.Context<boolean>
}

interface BridgedHostContextValues {
  headingHints: ReadonlyMap<string, string> | null
  notePageAbove: ((title: string | null) => ReactNode) | null
  dossier: boolean
}

let registeredHostEditorContexts: HostEditorContexts | null = null

/**
 * Registers the host's editor React contexts so `NoteProvider` contributions can bridge
 * them to a stable `DocumentEditor` without importing `src/components/**` from `src/lib/**`.
 */
export function registerHostEditorContexts(contexts: HostEditorContexts): void {
  registeredHostEditorContexts = contexts
}

export function resolveHostEditorContexts(): HostEditorContexts | null {
  if (registeredHostEditorContexts) return registeredHostEditorContexts
  const shared = (globalThis as Record<string, unknown>).__AMBY_SHARED_MODULES__ as
    Record<string, Record<string, unknown>> | undefined
  const pluginApi = shared?.["@amby/plugin-api"]
  if (
    pluginApi &&
    typeof pluginApi.HeadingHintsContext === "object" &&
    typeof pluginApi.NotePageAboveContext === "object" &&
    typeof pluginApi.NotePagesDossierContext === "object"
  ) {
    return {
      HeadingHintsContext:
        pluginApi.HeadingHintsContext as HostEditorContexts["HeadingHintsContext"],
      NotePageAboveContext:
        pluginApi.NotePageAboveContext as HostEditorContexts["NotePageAboveContext"],
      NotePagesDossierContext:
        pluginApi.NotePagesDossierContext as HostEditorContexts["NotePagesDossierContext"],
    }
  }
  return null
}

/** Where an outlet entry renders in the React tree. */
export type NoteProviderOutletPlacement = "provider" | "frame"

interface OutletEntry {
  target: HTMLElement
  placement: NoteProviderOutletPlacement
  render: () => ReactNode
}

interface NoteProviderOutletSnapshot {
  entries: ReadonlyMap<string, OutletEntry>
  /** How many mounted `EditorFrame` children host the "frame" placement. */
  frameHosts: number
}

interface NoteProviderOutletStore {
  set(id: string, entry: OutletEntry): void
  delete(id: string): void
  attachFrameHost(): () => void
  subscribe(listener: () => void): () => void
  getSnapshot(): NoteProviderOutletSnapshot
}

function createNoteProviderOutletStore(): NoteProviderOutletStore {
  let snapshot: NoteProviderOutletSnapshot = { entries: new Map(), frameHosts: 0 }
  const listeners = new Set<() => void>()
  const publish = (next: NoteProviderOutletSnapshot) => {
    snapshot = next
    for (const listener of listeners) listener()
  }
  return {
    set(id, entry) {
      const existing = snapshot.entries.get(id)
      if (
        existing &&
        existing.target === entry.target &&
        existing.placement === entry.placement &&
        existing.render === entry.render
      ) {
        return
      }
      const entries = new Map(snapshot.entries)
      entries.set(id, entry)
      publish({ ...snapshot, entries })
    },
    delete(id) {
      if (!snapshot.entries.has(id)) return
      const entries = new Map(snapshot.entries)
      entries.delete(id)
      publish({ ...snapshot, entries })
    },
    attachFrameHost() {
      publish({ ...snapshot, frameHosts: snapshot.frameHosts + 1 })
      let attached = true
      return () => {
        if (!attached) return
        attached = false
        publish({ ...snapshot, frameHosts: snapshot.frameHosts - 1 })
      }
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    getSnapshot() {
      return snapshot
    },
  }
}

const NoteProviderOutletContext = React.createContext<NoteProviderOutletStore | null>(null)

/**
 * Portals a plugin-contributed UI element (`EditorFrame`, `NoteTrail`, `TiptapPluginBridge`)
 * to render inside the pane's active `NoteProvider` stack so plugin-private React contexts
 * remain visible while `DocumentEditor` itself stays outside `NoteProvider` and never remounts.
 *
 * Placement `"frame"` is for what used to sit inside the editor (a `TiptapPluginBridge`): it
 * renders as a child of the active `EditorFrame` (see `NoteProviderFrameOutlet`), so it still
 * sees the contexts the frame provides to the editor, and falls back to the provider branch
 * while no frame is mounted.
 */
export function useNoteProviderOutlet(
  slotId: string,
  targetRef: React.RefObject<HTMLElement | null>,
  render: (() => ReactNode) | null,
  placement: NoteProviderOutletPlacement = "provider",
): boolean {
  const store = React.useContext(NoteProviderOutletContext)
  const renderRef = React.useRef(render)
  renderRef.current = render

  React.useLayoutEffect(() => {
    if (!store) return
    const target = targetRef.current
    const currentRender = renderRef.current
    if (!target || !currentRender) {
      store.delete(slotId)
      return
    }
    store.set(slotId, { target, placement, render: currentRender })
  })

  React.useLayoutEffect(() => {
    if (!store) return
    return () => {
      store.delete(slotId)
    }
  }, [slotId, store])

  return Boolean(store)
}

function useNoteProviderOutletMounted(slotId: string): boolean {
  const store = React.useContext(NoteProviderOutletContext)
  return React.useSyncExternalStore(
    store ? store.subscribe : noopUnsubscribe,
    store ? () => store.getSnapshot().entries.has(slotId) : () => false,
    () => false,
  )
}

function renderOutletEntries(
  entries: ReadonlyMap<string, OutletEntry>,
  accept: (entry: OutletEntry) => boolean,
): ReactNode {
  const portals: ReactNode[] = []
  for (const [id, entry] of entries) {
    if (!accept(entry)) continue
    portals.push(
      createPortal(<React.Fragment key={id}>{entry.render()}</React.Fragment>, entry.target, id),
    )
  }
  return portals.length > 0 ? <>{portals}</> : null
}

/**
 * Render this inside the children an `EditorFrame` receives. The entries with placement
 * `"frame"` (editor bridges) are then rendered here, as descendants of the frame.
 */
export function NoteProviderFrameOutlet(): ReactNode {
  const store = React.useContext(NoteProviderOutletContext)
  React.useLayoutEffect(() => store?.attachFrameHost(), [store])
  const snapshot = React.useSyncExternalStore(
    store ? store.subscribe : noopUnsubscribe,
    store ? store.getSnapshot : emptyOutletSnapshot,
    store ? store.getSnapshot : emptyOutletSnapshot,
  )
  // Same condition as the provider branch's (inverted), so an entry renders in exactly one place.
  if (snapshot.frameHosts === 0) return null
  return renderOutletEntries(snapshot.entries, (entry) => entry.placement === "frame")
}

const noopUnsubscribe = () => () => {}
const zeroSnapshot = () => 0
const EMPTY_OUTLET_SNAPSHOT: NoteProviderOutletSnapshot = { entries: new Map(), frameHosts: 0 }
const emptyOutletSnapshot = () => EMPTY_OUTLET_SNAPSHOT

function useRegistryVersion(getRegistry: () => EditorExtensionRegistry | undefined): number {
  const registry = getRegistry()
  return React.useSyncExternalStore(
    registry ? (listener) => registry.subscribe(listener) : noopUnsubscribe,
    registry ? () => registry.getVersion() : zeroSnapshot,
    zeroSnapshot,
  )
}

function sameHeadingHints(
  a: ReadonlyMap<string, string> | null,
  b: ReadonlyMap<string, string> | null,
): boolean {
  if (a === b) return true
  if (!a || !b || a.size !== b.size) return false
  for (const [key, value] of a) {
    if (b.get(key) !== value) return false
  }
  return true
}

function sameBridgedValues(a: BridgedHostContextValues, b: BridgedHostContextValues): boolean {
  return (
    a.dossier === b.dossier &&
    a.notePageAbove === b.notePageAbove &&
    sameHeadingHints(a.headingHints, b.headingHints)
  )
}

const managedEditorFrameRegistries = new WeakMap<
  ComponentType<EditorFrameProps>,
  () => EditorExtensionRegistry | undefined
>()

export function getManagedEditorFrameRegistry(
  frame: ComponentType<EditorFrameProps> | undefined,
): (() => EditorExtensionRegistry | undefined) | null {
  if (!frame) return null
  return managedEditorFrameRegistries.get(frame) ?? null
}

/**
 * Builds a single stable `EditorExtensionContribution` whose `NoteProvider`, `EditorFrame`,
 * and `NoteTrail` keep fixed component identities across plugin enable, reload, and disable.
 */
export function createStableEditorHostContribution(
  getRegistry: () => EditorExtensionRegistry | undefined,
): EditorExtensionContribution {
  function HostContextObserver({
    contexts,
    onChange,
  }: {
    contexts: HostEditorContexts
    onChange: (next: BridgedHostContextValues) => void
  }) {
    const headingHints = React.useContext(contexts.HeadingHintsContext)
    const notePageAbove = React.useContext(contexts.NotePageAboveContext)
    const dossier = React.useContext(contexts.NotePagesDossierContext)

    React.useLayoutEffect(() => {
      onChange({ headingHints, notePageAbove, dossier })
    }, [dossier, headingHints, notePageAbove, onChange])

    return null
  }

  function NoteProviderOutletRenderer({ store }: { store: NoteProviderOutletStore }) {
    const snapshot = React.useSyncExternalStore(
      store.subscribe,
      store.getSnapshot,
      store.getSnapshot,
    )
    return renderOutletEntries(
      snapshot.entries,
      (entry) => entry.placement === "provider" || snapshot.frameHosts === 0,
    )
  }

  const NoteProvidersBranch = React.memo(function NoteProvidersBranch({
    providers,
    noteId,
    outletStore,
    hostContexts,
    onBridgeChange,
  }: {
    providers: Array<{ id: string; Component: ComponentType<NoteProviderProps> }>
    noteId: string | null
    outletStore: NoteProviderOutletStore
    hostContexts: HostEditorContexts | null
    onBridgeChange: (next: BridgedHostContextValues) => void
  }) {
    const hasProviders = providers.length > 0
    const inner = (
      <>
        {hostContexts && hasProviders && (
          <HostContextObserver contexts={hostContexts} onChange={onBridgeChange} />
        )}
        <NoteProviderOutletRenderer store={outletStore} />
      </>
    )
    const branch = providers.reduceRight<ReactNode>(
      (acc, { id, Component }) => (
        <Component key={id} noteId={noteId}>
          {acc}
        </Component>
      ),
      inner,
    )
    return (
      <div style={{ display: "none" }} aria-hidden="true">
        {branch}
      </div>
    )
  })

  function HostContextBridge({
    contexts,
    active,
    bridged,
    children,
  }: {
    contexts: HostEditorContexts
    active: boolean
    bridged: BridgedHostContextValues | null
    children: ReactNode
  }) {
    const outerHeadingHints = React.useContext(contexts.HeadingHintsContext)
    const outerNotePageAbove = React.useContext(contexts.NotePageAboveContext)
    const outerDossier = React.useContext(contexts.NotePagesDossierContext)
    const useBridged = active && bridged !== null

    return (
      <contexts.NotePagesDossierContext.Provider
        value={useBridged ? bridged.dossier : outerDossier}
      >
        <contexts.HeadingHintsContext.Provider
          value={useBridged ? bridged.headingHints : outerHeadingHints}
        >
          <contexts.NotePageAboveContext.Provider
            value={useBridged ? bridged.notePageAbove : outerNotePageAbove}
          >
            {children}
          </contexts.NotePageAboveContext.Provider>
        </contexts.HeadingHintsContext.Provider>
      </contexts.NotePagesDossierContext.Provider>
    )
  }
  function StableNoteProviderHost({ noteId, children }: NoteProviderProps) {
    const version = useRegistryVersion(getRegistry)
    const providers = React.useMemo(
      () => getRegistry()?.getNoteProviders() ?? [],
      // eslint-disable-next-line react-hooks/exhaustive-deps -- version tracks registry updates
      [version],
    )
    const [outletStore] = React.useState(createNoteProviderOutletStore)
    // Capture resolved contexts once per mount so the Fiber shape around `children` never changes.
    const [hostContexts] = React.useState(resolveHostEditorContexts)
    // Keep null until HostContextObserver publishes once so descendants see outer values instead
    // of spurious defaults during the initial mount commit.
    const [bridged, setBridged] = React.useState<BridgedHostContextValues | null>(null)

    const handleBridgeChange = React.useCallback((next: BridgedHostContextValues) => {
      setBridged((prev) => (prev && sameBridgedValues(prev, next) ? prev : next))
    }, [])

    const hasProviders = providers.length > 0
    React.useLayoutEffect(() => {
      if (!hasProviders) {
        setBridged((prev) => (prev === null ? prev : null))
      }
    }, [hasProviders])

    const content = hostContexts ? (
      <HostContextBridge contexts={hostContexts} active={hasProviders} bridged={bridged}>
        {children}
      </HostContextBridge>
    ) : (
      children
    )

    return (
      <NoteProviderOutletContext.Provider value={outletStore}>
        <NoteProvidersBranch
          providers={providers}
          noteId={noteId}
          outletStore={outletStore}
          hostContexts={hostContexts}
          onBridgeChange={handleBridgeChange}
        />
        {content}
      </NoteProviderOutletContext.Provider>
    )
  }

  function StableEditorFrameBridge(props: EditorFrameProps) {
    const version = useRegistryVersion(getRegistry)
    const activeFrame = React.useMemo(
      () => getRegistry()?.getEditorFrames()[0]?.Component ?? null,
      // eslint-disable-next-line react-hooks/exhaustive-deps -- version tracks registry updates
      [version],
    )
    if (!activeFrame) return <>{props.children}</>
    const Frame = activeFrame
    return <Frame {...props} />
  }
  managedEditorFrameRegistries.set(StableEditorFrameBridge, getRegistry)

  function StableNoteTrailHost(props: NoteTrailProps) {
    const version = useRegistryVersion(getRegistry)
    const activeTrail = React.useMemo(
      () => getRegistry()?.getNoteTrails()[0]?.Component ?? null,
      // eslint-disable-next-line react-hooks/exhaustive-deps -- version tracks registry updates
      [version],
    )
    const targetRef = React.useRef<HTMLDivElement>(null)
    const slotId = React.useId()
    const slotKey = `note-trail:${slotId}`
    const renderTrail = React.useMemo(
      () =>
        activeTrail
          ? () =>
              createElement(activeTrail, {
                noteId: props.noteId,
                folderCrumbs: props.folderCrumbs,
                onOpenPage: props.onOpenPage,
                onOpenTab: props.onOpenTab,
                onOpenNote: props.onOpenNote,
                render: props.render,
              })
          : null,
      [
        activeTrail,
        props.folderCrumbs,
        props.noteId,
        props.onOpenNote,
        props.onOpenPage,
        props.onOpenTab,
        props.render,
      ],
    )
    const renderedInOutlet = useNoteProviderOutlet(slotKey, targetRef, renderTrail)
    const outletEntryMounted = useNoteProviderOutletMounted(slotKey)

    if (!activeTrail) {
      return props.render(props.folderCrumbs)
    }
    if (renderedInOutlet) {
      // Keep the normal header mounted until the portal entry exists so the 40px header never
      // collapses for a commit and lets WebKit clamp the editor's scrollTop.
      return (
        <>
          <div ref={targetRef} className="contents" />
          {!outletEntryMounted && props.render(props.folderCrumbs)}
        </>
      )
    }
    const Trail = activeTrail
    return <Trail {...props} />
  }

  return {
    id: STABLE_EDITOR_HOST_CONTRIBUTION_ID,
    NoteProvider: StableNoteProviderHost,
    EditorFrame: StableEditorFrameBridge,
    NoteTrail: StableNoteTrailHost,
  }
}

export function scopePluginRender<Args extends unknown[]>(
  pluginId: string,
  render: (...args: Args) => ReactNode,
): (...args: Args) => ReactNode {
  function Content({ args }: { args: Args }) {
    return render(...args)
  }
  return (...args) => (
    <PluginRoot pluginId={pluginId}>
      <Content args={args} />
    </PluginRoot>
  )
}

export function scopePluginComponent<Props extends object>(
  pluginId: string,
  Component: ComponentType<Props>,
): ComponentType<Props> {
  return (props) => (
    <PluginRoot pluginId={pluginId}>
      <Component {...props} />
    </PluginRoot>
  )
}

export function scopePluginTab(
  pluginId: string,
  contribution: TabKindContribution,
): TabKindContribution {
  return {
    ...contribution,
    render: scopePluginRender(pluginId, contribution.render.bind(contribution)),
  }
}

export function scopePluginDocumentEditor(
  pluginId: string,
  contribution: DocumentEditorContribution,
): DocumentEditorContribution {
  return {
    ...contribution,
    load: async () => {
      const { default: Editor } = await contribution.load()
      return {
        default: (props) => (
          <PluginRoot pluginId={pluginId}>
            <Editor {...props} />
          </PluginRoot>
        ),
      }
    },
  }
}

function scopeTiptapExtension(pluginId: string, extension: AnyExtension): AnyExtension {
  let scoped = extension
  if (getExtensionField(extension, "addExtensions")) {
    scoped = scoped.extend({
      addExtensions() {
        return (this.parent?.() ?? []).map((child) => scopeTiptapExtension(pluginId, child))
      },
    })
  }
  if (scoped.type !== "node" || !getExtensionField(scoped, "addNodeView")) return scoped
  return (scoped as Node).extend({
    addNodeView(): ReturnType<NonNullable<NodeConfig["addNodeView"]>> {
      const render = this.parent?.()
      if (!render) return null
      return (props) => {
        const nodeView = render(props)
        const dom = nodeView.dom
        if (dom.nodeType === 1) (dom as Element).setAttribute("data-amby-plugin", pluginId)

        // A plugin can bundle its own Tiptap React runtime.
        const { renderer } = nodeView as typeof nodeView & { renderer?: ReactRenderer }
        if (
          renderer?.element === dom &&
          renderer.component &&
          typeof renderer.render === "function"
        ) {
          // Keep the node view's first DOM child as Tiptap's NodeViewWrapper.
          // Its existing renderer element carries the DOM scope.
          const Component = renderer.component
          renderer.component = (componentProps: object) => (
            <PluginScopeProvider pluginId={pluginId}>
              {createElement(Component, componentProps)}
            </PluginScopeProvider>
          )
          renderer.render()
        }
        return nodeView
      }
    },
  })
}

export function scopePluginEditor(
  pluginId: string,
  contribution: EditorExtensionContribution,
): EditorExtensionContribution {
  const { TiptapPluginBridge, NoteProvider, EditorFrame, NoteTrail } = contribution
  return {
    ...contribution,
    tiptapExtensions: contribution.tiptapExtensions?.map((extension) =>
      scopeTiptapExtension(pluginId, extension),
    ),
    TiptapPluginBridge: TiptapPluginBridge && scopePluginComponent(pluginId, TiptapPluginBridge),
    NoteProvider: NoteProvider && scopePluginComponent(pluginId, NoteProvider),
    EditorFrame: EditorFrame && scopePluginComponent(pluginId, EditorFrame),
    NoteTrail: NoteTrail && scopePluginComponent(pluginId, NoteTrail),
  }
}
