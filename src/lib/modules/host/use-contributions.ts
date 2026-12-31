import * as React from "react"
import type { TreeItem } from "@/lib/storage"
import type { TabKind } from "./tab-types"
import { moduleHost } from "./module-host"
import { createStableEditorHostContribution } from "./plugin-contributions"
import type {
  CreateSectionProvider,
  DocumentEditorLayer,
  DocumentEditorProps,
  EditorExtensionContribution,
  EmptyTabSection,
  FilesPanelViewContribution,
  TabKindContribution,
  TreeContextMenuItem,
} from "./sdk"

const NOOP_UNSUBSCRIBE = () => () => {}
const ZERO_SNAPSHOT = () => 0
const stableEditorHostContribution = createStableEditorHostContribution(
  () => moduleHost?.editorExtensions,
)

export function usePanelContributionsVersion(): number {
  const panels = moduleHost?.panels
  return React.useSyncExternalStore(
    panels ? (listener) => panels.subscribe(listener) : NOOP_UNSUBSCRIBE,
    panels ? () => panels.getVersion() : ZERO_SNAPSHOT,
    ZERO_SNAPSHOT,
  )
}

export function useVisibleFilesPanelViews(): FilesPanelViewContribution[] {
  const version = usePanelContributionsVersion()
  return React.useMemo(
    () => (moduleHost?.panels ? moduleHost.panels.getVisibleFilesViews() : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- version tracks registry & provider updates
    [version],
  )
}

export function useCreateSections(): CreateSectionProvider[] {
  const version = usePanelContributionsVersion()
  return React.useMemo(
    () => (moduleHost?.panels ? moduleHost.panels.getCreateSections() : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- version tracks registry & provider updates
    [version],
  )
}

export function useEmptyTabSections(): EmptyTabSection[] {
  const version = usePanelContributionsVersion()
  return React.useMemo(
    () => (moduleHost?.panels ? moduleHost.panels.getEmptyTabSections() : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- version tracks registry & provider updates
    [version],
  )
}

export function useTreeDecorationsVersion(): number {
  const registry = moduleHost?.treeDecorations
  return React.useSyncExternalStore(
    registry ? (listener) => registry.subscribe(listener) : NOOP_UNSUBSCRIBE,
    registry ? () => registry.getVersion() : ZERO_SNAPSHOT,
    ZERO_SNAPSHOT,
  )
}

export function useDecoratedTree(items: TreeItem[], vault: string | null): TreeItem[] {
  const version = useTreeDecorationsVersion()
  return React.useMemo(
    () =>
      moduleHost?.treeDecorations
        ? moduleHost.treeDecorations.decorateTree(items, { vault })
        : items,
    // eslint-disable-next-line react-hooks/exhaustive-deps -- version tracks registry & provider updates
    [items, vault, version],
  )
}

export function useTreeRevealTarget(vault: string | null): { folderId: string } | null {
  const version = useTreeDecorationsVersion()
  return React.useMemo(
    () => (moduleHost?.treeDecorations ? moduleHost.treeDecorations.getRevealTarget(vault) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- version tracks registry & provider updates
    [vault, version],
  )
}

export function useTreeContextMenuItems(
  item: TreeItem,
  vault: string | null,
): TreeContextMenuItem[] {
  const version = useTreeDecorationsVersion()
  return React.useMemo(
    () =>
      moduleHost?.treeDecorations
        ? moduleHost.treeDecorations.getContextMenuItems(item, { vault })
        : [],
    // eslint-disable-next-line react-hooks/exhaustive-deps -- version tracks registry & provider updates
    [item, vault, version],
  )
}

export function useTabKindsVersion(): number {
  const registry = moduleHost?.tabKinds
  return React.useSyncExternalStore(
    registry ? (listener) => registry.subscribe(listener) : NOOP_UNSUBSCRIBE,
    registry ? () => registry.getVersion() : ZERO_SNAPSHOT,
    ZERO_SNAPSHOT,
  )
}

export function useTabKind(kind: TabKind | undefined): TabKindContribution | undefined {
  const version = useTabKindsVersion()
  return React.useMemo(
    () => (kind && moduleHost?.tabKinds ? moduleHost.tabKinds.get(kind) : undefined),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- version tracks registry & provider updates
    [kind, version],
  )
}

export function useEditorExtensionsVersion(): number {
  const registry = moduleHost?.editorExtensions
  return React.useSyncExternalStore(
    registry ? (listener) => registry.subscribe(listener) : NOOP_UNSUBSCRIBE,
    registry ? () => registry.getVersion() : ZERO_SNAPSHOT,
    ZERO_SNAPSHOT,
  )
}

export function useEditorExtensions(): EditorExtensionContribution[] {
  const version = useEditorExtensionsVersion()
  return React.useMemo(() => {
    const raw = moduleHost?.editorExtensions ? moduleHost.editorExtensions.getAll() : []
    const normalized = raw.map(
      ({ NoteProvider: _np, EditorFrame: _ef, NoteTrail: _nt, ...rest }) => rest,
    )
    return [stableEditorHostContribution, ...normalized]
    // eslint-disable-next-line react-hooks/exhaustive-deps -- version tracks registry & provider updates
  }, [version])
}

/** The editor a module contributes for a layer, or null while none is active. */
export function useDocumentEditor(
  layer: DocumentEditorLayer,
): React.ComponentType<DocumentEditorProps> | null {
  const registry = moduleHost?.documentEditors
  React.useSyncExternalStore(
    registry ? (listener) => registry.subscribe(listener) : NOOP_UNSUBSCRIBE,
    registry ? () => registry.getVersion() : ZERO_SNAPSHOT,
    ZERO_SNAPSHOT,
  )
  return registry?.getComponent(layer) ?? null
}

export function useHiddenDatabasePropertyIds(databaseId: string | null): Set<string> {
  const version = useEditorExtensionsVersion()
  return React.useMemo(
    () =>
      databaseId && moduleHost?.editorExtensions
        ? moduleHost.editorExtensions.getHiddenDatabasePropertyIds(databaseId)
        : new Set<string>(),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- version tracks registry & provider updates
    [databaseId, version],
  )
}
