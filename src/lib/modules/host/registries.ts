import { ObservableRegistry } from "./observable-registry"
import type { Extension as CodeMirrorExtension } from "@codemirror/state"
import type { AnyExtension, Editor as TiptapEditorInstance } from "@tiptap/core"
import type { TFunction } from "i18next"
import * as React from "react"
import type { PathChange, TreeItem } from "@/lib/storage"
import type { EditorFrameProps, NoteTrailProps } from "./editor-types"
import type { ActionDef, PanelDef, PanelId } from "./panel-types"
import type { Tab, TabKind, TabTarget } from "./tab-types"
import type {
  BackgroundTaskHandle,
  CreateSectionProvider,
  DocumentEditorContribution,
  DocumentEditorLayer,
  DocumentEditorProps,
  EditorExtensionContribution,
  EmptyTabSection,
  FileHandlerDefinition,
  FilesPanelViewContribution,
  NoteProviderProps,
  PathsMovedListener,
  TabHeaderIcon,
  TabKindContribution,
  TreeContextMenuItem,
  TreeDecorationContext,
  TreeDecorationProvider,
  TreeItemDecoration,
  TreeItemSelectContext,
} from "./sdk"

export class FileHandlerRegistry {
  private handlers = new Map<string, FileHandlerDefinition>()

  register(handler: FileHandlerDefinition): () => void {
    const ext = handler.extension.toLowerCase().replace(/^\./, "")
    this.handlers.set(ext, handler)
    return () => {
      if (this.handlers.get(ext) === handler) {
        this.handlers.delete(ext)
      }
    }
  }

  getHandler(extension: string): FileHandlerDefinition | undefined {
    const ext = extension.toLowerCase().replace(/^\./, "")
    return this.handlers.get(ext)
  }

  hasHandler(extension: string): boolean {
    const ext = extension.toLowerCase().replace(/^\./, "")
    return this.handlers.has(ext)
  }

  unregisterAllForModule(moduleId: string): void {
    for (const [ext, handler] of this.handlers.entries()) {
      if (handler.moduleId === moduleId) {
        this.handlers.delete(ext)
      }
    }
  }

  clear(): void {
    this.handlers.clear()
  }
}

export class PanelContributionRegistry extends ObservableRegistry {
  private panels = new Map<string, { panel: PanelDef; moduleId: string; unsub?: () => void }>()
  private filesViews = new Map<
    string,
    { view: FilesPanelViewContribution; moduleId: string; unsub?: () => void }
  >()
  private createSections = new Map<
    string,
    { section: CreateSectionProvider; moduleId: string; unsub?: () => void }
  >()
  private emptyTabSections = new Map<string, { section: EmptyTabSection; moduleId: string }>()

  register(panel: PanelDef, moduleId: string): () => void {
    this.panels.get(panel.id)?.unsub?.()
    const unsub = panel.subscribeVisibility?.(() => this.notify())
    this.panels.set(panel.id, { panel, moduleId, unsub })
    this.notify()
    return () => {
      const existing = this.panels.get(panel.id)
      if (existing?.panel === panel) {
        existing.unsub?.()
        this.panels.delete(panel.id)
        this.notify()
      }
    }
  }

  getPanel(id: string): PanelDef | undefined {
    return this.panels.get(id)?.panel
  }

  getAllPanels(): PanelDef[] {
    return Array.from(this.panels.values()).map((p) => p.panel)
  }

  /** Whether a dock button for `defId` should currently be shown in the activity bar. */
  isDockVisible(defId: string): boolean {
    const entry = this.panels.get(defId)
    if (!entry?.panel.isDockVisible) return true
    return entry.panel.isDockVisible()
  }

  /**
   * Resolves a saved panel ID (including a registered panel's `legacyIds`) to its canonical
   * panel ID and current dock visibility, or `null` if no registered panel claims it.
   */
  resolvePanelId(id: string): { panelId: PanelId; visible: boolean } | null {
    const direct = this.panels.get(id)?.panel
    if (direct) {
      return { panelId: direct.id, visible: direct.isDockVisible ? direct.isDockVisible() : true }
    }
    for (const { panel } of this.panels.values()) {
      if (panel.legacyIds?.includes(id)) {
        return { panelId: panel.id, visible: panel.isDockVisible ? panel.isDockVisible() : true }
      }
    }
    return null
  }

  registerFilesView(view: FilesPanelViewContribution, moduleId: string): () => void {
    this.filesViews.get(view.id)?.unsub?.()
    const unsub = view.subscribe?.(() => this.notify())
    this.filesViews.set(view.id, { view, moduleId, unsub })
    this.notify()
    return () => {
      const existing = this.filesViews.get(view.id)
      if (existing?.view === view) {
        existing.unsub?.()
        this.filesViews.delete(view.id)
        this.notify()
      }
    }
  }

  getFilesViews(): FilesPanelViewContribution[] {
    return Array.from(this.filesViews.values()).map((entry) => entry.view)
  }

  getVisibleFilesViews(): FilesPanelViewContribution[] {
    return this.getFilesViews().filter((view) => (view.isVisible ? view.isVisible() : true))
  }

  registerCreateSection(section: CreateSectionProvider, moduleId: string): () => void {
    this.createSections.get(section.id)?.unsub?.()
    const unsub = section.subscribe?.(() => this.notify())
    this.createSections.set(section.id, { section, moduleId, unsub })
    this.notify()
    return () => {
      const existing = this.createSections.get(section.id)
      if (existing?.section === section) {
        existing.unsub?.()
        this.createSections.delete(section.id)
        this.notify()
      }
    }
  }

  getCreateSections(): CreateSectionProvider[] {
    return Array.from(this.createSections.values()).map((entry) => entry.section)
  }

  registerEmptyTabSection(section: EmptyTabSection, moduleId: string): () => void {
    this.emptyTabSections.set(section.id, { section, moduleId })
    this.notify()
    return () => {
      const existing = this.emptyTabSections.get(section.id)
      if (existing?.section === section) {
        this.emptyTabSections.delete(section.id)
        this.notify()
      }
    }
  }

  getEmptyTabSections(): EmptyTabSection[] {
    return Array.from(this.emptyTabSections.values()).map((entry) => entry.section)
  }

  unregisterAllForModule(moduleId: string): void {
    let changed = false
    for (const [id, entry] of this.panels.entries()) {
      if (entry.moduleId === moduleId) {
        entry.unsub?.()
        this.panels.delete(id)
        changed = true
      }
    }
    for (const [id, entry] of this.filesViews.entries()) {
      if (entry.moduleId === moduleId) {
        entry.unsub?.()
        this.filesViews.delete(id)
        changed = true
      }
    }
    for (const [id, entry] of this.createSections.entries()) {
      if (entry.moduleId === moduleId) {
        entry.unsub?.()
        this.createSections.delete(id)
        changed = true
      }
    }
    for (const [id, entry] of this.emptyTabSections.entries()) {
      if (entry.moduleId === moduleId) {
        this.emptyTabSections.delete(id)
        changed = true
      }
    }
    if (changed) this.notify()
  }

  clear(): void {
    for (const entry of this.panels.values()) entry.unsub?.()
    for (const entry of this.filesViews.values()) entry.unsub?.()
    for (const entry of this.createSections.values()) entry.unsub?.()
    const hadAny =
      this.panels.size > 0 ||
      this.filesViews.size > 0 ||
      this.createSections.size > 0 ||
      this.emptyTabSections.size > 0
    this.panels.clear()
    this.filesViews.clear()
    this.createSections.clear()
    this.emptyTabSections.clear()
    if (hadAny) this.notify()
  }
}

export class CommandContributionRegistry extends ObservableRegistry {
  private commands = new Map<string, { action: ActionDef; moduleId: string }>()

  register(action: ActionDef, moduleId: string): () => void {
    this.commands.set(action.id, { action, moduleId })
    this.notify()
    return () => {
      const existing = this.commands.get(action.id)
      if (existing?.action === action) {
        this.commands.delete(action.id)
        this.notify()
      }
    }
  }

  getCommand(id: string): ActionDef | undefined {
    return this.commands.get(id)?.action
  }

  getAllCommands(): ActionDef[] {
    return Array.from(this.commands.values()).map((c) => c.action)
  }

  unregisterAllForModule(moduleId: string): void {
    let changed = false
    for (const [id, entry] of this.commands.entries()) {
      if (entry.moduleId === moduleId) {
        this.commands.delete(id)
        changed = true
      }
    }
    if (changed) this.notify()
  }

  clear(): void {
    if (this.commands.size === 0) return
    this.commands.clear()
    this.notify()
  }
}

export class TaskContributionRegistry {
  private tasks = new Map<string, BackgroundTaskHandle>()

  register(task: BackgroundTaskHandle): () => void {
    this.tasks.set(task.id, task)
    return () => {
      if (this.tasks.get(task.id) === task) {
        this.tasks.delete(task.id)
      }
    }
  }

  getActiveTasks(): BackgroundTaskHandle[] {
    return Array.from(this.tasks.values())
  }

  async stopAllForModule(moduleId: string): Promise<void> {
    const tasksToStop: BackgroundTaskHandle[] = []
    for (const [id, task] of this.tasks.entries()) {
      if (task.moduleId === moduleId) {
        tasksToStop.push(task)
        this.tasks.delete(id)
      }
    }
    await Promise.all(
      tasksToStop.map(async (task) => {
        try {
          await task.stop()
        } catch (error) {
          console.error(
            `Failed to stop background task "${task.id}" for module "${moduleId}":`,
            error,
          )
        }
      }),
    )
  }

  clear(): void {
    this.tasks.clear()
  }
}

function applyItemDecorators(
  items: TreeItem[],
  decorators: NonNullable<TreeDecorationProvider["decorateItem"]>[],
  ctx: TreeDecorationContext,
): TreeItem[] {
  let changed = false
  const collected: { item: TreeItem; sortGroup: number; index: number }[] = []

  for (let index = 0; index < items.length; index += 1) {
    const original = items[index]
    let current = original
    let hidden = false
    let sortGroup = 0
    const extraChildren: TreeItem[] = []

    for (const decorate of decorators) {
      const result: TreeItemDecoration | null | undefined = decorate(current, ctx)
      if (!result) continue
      if (result.hidden) {
        hidden = true
        break
      }
      if (result.sortGroup !== undefined) {
        sortGroup = result.sortGroup
      }
      const nextIcon = result.icon !== undefined ? result.icon : current.icon
      const nextStatusIcon =
        result.statusIcon !== undefined ? result.statusIcon : current.statusIcon
      const nextName = result.label !== undefined ? result.label : current.name
      if (
        nextIcon !== current.icon ||
        nextStatusIcon !== current.statusIcon ||
        nextName !== current.name
      ) {
        current = {
          ...current,
          icon: nextIcon,
          statusIcon: nextStatusIcon,
          name: nextName,
        }
      }
      if (result.extraChildren && result.extraChildren.length > 0) {
        extraChildren.push(...result.extraChildren)
      }
    }

    if (hidden) {
      changed = true
      continue
    }

    const decoratedChildren = current.children
      ? applyItemDecorators(current.children, decorators, ctx)
      : undefined
    const finalChildren =
      extraChildren.length > 0
        ? [...(decoratedChildren ?? []), ...extraChildren]
        : decoratedChildren

    if (current !== original || finalChildren !== original.children) {
      changed = true
      current =
        finalChildren === current.children ? current : { ...current, children: finalChildren }
    }

    collected.push({ item: current, sortGroup, index })
  }

  const hasCustomSort = collected.some((entry) => entry.sortGroup !== 0)
  if (hasCustomSort) {
    collected.sort((a, b) => a.sortGroup - b.sortGroup || a.index - b.index)
    changed = true
  }

  return changed ? collected.map((entry) => entry.item) : items
}

export class TreeDecorationRegistry extends ObservableRegistry {
  private providers = new Map<
    string,
    { provider: TreeDecorationProvider; moduleId: string; unsub?: () => void }
  >()

  register(provider: TreeDecorationProvider, moduleId: string): () => void {
    this.providers.get(provider.id)?.unsub?.()
    const unsub = provider.subscribe?.(() => this.notify())
    this.providers.set(provider.id, { provider, moduleId, unsub })
    this.notify()
    return () => {
      const existing = this.providers.get(provider.id)
      if (existing?.provider === provider) {
        existing.unsub?.()
        this.providers.delete(provider.id)
        this.notify()
      }
    }
  }

  getProviders(): TreeDecorationProvider[] {
    return Array.from(this.providers.values()).map((entry) => entry.provider)
  }

  decorateTree(items: TreeItem[], ctx: TreeDecorationContext): TreeItem[] {
    if (this.providers.size === 0) return items
    let result = items
    const itemDecorators: NonNullable<TreeDecorationProvider["decorateItem"]>[] = []
    for (const { provider } of this.providers.values()) {
      if (provider.decorateTree) {
        result = provider.decorateTree(result, ctx)
      }
      if (provider.decorateItem) {
        itemDecorators.push(provider.decorateItem)
      }
    }
    if (itemDecorators.length > 0) {
      result = applyItemDecorators(result, itemDecorators, ctx)
    }
    return result
  }

  getContextMenuItems(item: TreeItem, ctx: TreeDecorationContext): TreeContextMenuItem[] {
    if (this.providers.size === 0) return []
    const menuItems: TreeContextMenuItem[] = []
    for (const { provider } of this.providers.values()) {
      const deco = provider.decorateItem?.(item, ctx)
      if (deco?.contextMenuItems) {
        menuItems.push(...deco.contextMenuItems)
      }
    }
    return menuItems
  }

  handleSelectItem(item: TreeItem, ctx: TreeItemSelectContext): boolean {
    for (const { provider } of this.providers.values()) {
      if (provider.onSelectItem?.(item, ctx)) {
        return true
      }
    }
    return false
  }

  getRevealTarget(vault: string | null): { folderId: string } | null {
    for (const { provider } of this.providers.values()) {
      const target = provider.getRevealTarget?.(vault)
      if (target) return target
    }
    return null
  }

  clearRevealTarget(vault: string | null): void {
    for (const { provider } of this.providers.values()) {
      provider.clearRevealTarget?.(vault)
    }
  }

  unregisterAllForModule(moduleId: string): void {
    let changed = false
    for (const [id, entry] of this.providers.entries()) {
      if (entry.moduleId === moduleId) {
        entry.unsub?.()
        this.providers.delete(id)
        changed = true
      }
    }
    if (changed) this.notify()
  }

  clear(): void {
    if (this.providers.size === 0) return
    for (const entry of this.providers.values()) entry.unsub?.()
    this.providers.clear()
    this.notify()
  }
}

export class TabKindRegistry extends ObservableRegistry {
  private kinds = new Map<
    TabKind,
    { contribution: TabKindContribution; moduleId: string; unsub?: () => void }
  >()

  register(contribution: TabKindContribution, moduleId: string): () => void {
    this.kinds.get(contribution.kind)?.unsub?.()
    const unsub = contribution.subscribe?.(() => this.notify())
    this.kinds.set(contribution.kind, { contribution, moduleId, unsub })
    this.notify()
    return () => {
      const existing = this.kinds.get(contribution.kind)
      if (existing?.contribution === contribution) {
        existing.unsub?.()
        this.kinds.delete(contribution.kind)
        this.notify()
      }
    }
  }

  get(kind: TabKind): TabKindContribution | undefined {
    return this.kinds.get(kind)?.contribution
  }

  getAll(): TabKindContribution[] {
    return Array.from(this.kinds.values()).map((entry) => entry.contribution)
  }

  isVirtualKind(kind: TabKind): boolean {
    return Boolean(this.kinds.get(kind)?.contribution.isVirtual)
  }

  resolveHistoryTarget(fileId: string, t: TFunction): TabTarget | null {
    for (const { contribution } of this.kinds.values()) {
      const target = contribution.resolveHistoryTarget?.(fileId, t)
      if (target) return target
    }
    return null
  }

  resolveLinkTarget(target: string, t: TFunction): TabTarget | null {
    for (const { contribution } of this.kinds.values()) {
      const resolved = contribution.resolveLinkTarget?.(target, t)
      if (resolved) return resolved
    }
    return null
  }

  getTabIcon(tab: Tab): TabHeaderIcon | null {
    return this.kinds.get(tab.kind)?.contribution.getTabIcon?.(tab) ?? null
  }

  unregisterAllForModule(moduleId: string): void {
    let changed = false
    for (const [kind, entry] of this.kinds.entries()) {
      if (entry.moduleId === moduleId) {
        entry.unsub?.()
        this.kinds.delete(kind)
        changed = true
      }
    }
    if (changed) this.notify()
  }

  clear(): void {
    if (this.kinds.size === 0) return
    for (const entry of this.kinds.values()) entry.unsub?.()
    this.kinds.clear()
    this.notify()
  }
}

export class EditorExtensionRegistry extends ObservableRegistry {
  private extensions = new Map<
    string,
    { contribution: EditorExtensionContribution; moduleId: string; unsub?: () => void }
  >()

  register(contribution: EditorExtensionContribution, moduleId: string): () => void {
    this.extensions.get(contribution.id)?.unsub?.()
    const unsub = contribution.subscribe?.(() => this.notify())
    this.extensions.set(contribution.id, { contribution, moduleId, unsub })
    this.notify()
    return () => {
      const existing = this.extensions.get(contribution.id)
      if (existing?.contribution === contribution) {
        existing.unsub?.()
        this.extensions.delete(contribution.id)
        this.notify()
      }
    }
  }

  getAll(): EditorExtensionContribution[] {
    return Array.from(this.extensions.values()).map((entry) => entry.contribution)
  }

  getTiptapExtensions(): AnyExtension[] {
    const out: AnyExtension[] = []
    for (const { contribution } of this.extensions.values()) {
      if (contribution.tiptapExtensions) out.push(...contribution.tiptapExtensions)
    }
    return out
  }

  getTiptapPluginBridges(): Array<{
    id: string
    Component: React.ComponentType<{ editor: TiptapEditorInstance }>
  }> {
    const out: Array<{
      id: string
      Component: React.ComponentType<{ editor: TiptapEditorInstance }>
    }> = []
    for (const { contribution } of this.extensions.values()) {
      if (contribution.TiptapPluginBridge) {
        out.push({ id: contribution.id, Component: contribution.TiptapPluginBridge })
      }
    }
    return out
  }

  getCodeMirrorExtensions(): CodeMirrorExtension[] {
    const out: CodeMirrorExtension[] = []
    for (const { contribution } of this.extensions.values()) {
      if (contribution.codeMirrorExtensions) out.push(...contribution.codeMirrorExtensions)
    }
    return out
  }

  getNoteProviders(): Array<{
    id: string
    Component: React.ComponentType<NoteProviderProps>
  }> {
    const out: Array<{ id: string; Component: React.ComponentType<NoteProviderProps> }> = []
    for (const { contribution } of this.extensions.values()) {
      if (contribution.NoteProvider) {
        out.push({ id: contribution.id, Component: contribution.NoteProvider })
      }
    }
    return out
  }

  getEditorFrames(): Array<{
    id: string
    Component: React.ComponentType<EditorFrameProps>
  }> {
    const out: Array<{ id: string; Component: React.ComponentType<EditorFrameProps> }> = []
    for (const { contribution } of this.extensions.values()) {
      if (contribution.EditorFrame) {
        out.push({ id: contribution.id, Component: contribution.EditorFrame })
      }
    }
    return out
  }

  getNoteTrails(): Array<{
    id: string
    Component: React.ComponentType<NoteTrailProps>
  }> {
    const out: Array<{ id: string; Component: React.ComponentType<NoteTrailProps> }> = []
    for (const { contribution } of this.extensions.values()) {
      if (contribution.NoteTrail) {
        out.push({ id: contribution.id, Component: contribution.NoteTrail })
      }
    }
    return out
  }

  getHiddenDatabasePropertyIds(databaseId: string): Set<string> {
    const hidden = new Set<string>()
    for (const { contribution } of this.extensions.values()) {
      const ids = contribution.getHiddenDatabasePropertyIds?.(databaseId)
      if (ids) {
        for (const id of ids) hidden.add(id)
      }
    }
    return hidden
  }

  unregisterAllForModule(moduleId: string): void {
    let changed = false
    for (const [id, entry] of this.extensions.entries()) {
      if (entry.moduleId === moduleId) {
        entry.unsub?.()
        this.extensions.delete(id)
        changed = true
      }
    }
    if (changed) this.notify()
  }

  clear(): void {
    if (this.extensions.size === 0) return
    for (const entry of this.extensions.values()) entry.unsub?.()
    this.extensions.clear()
    this.notify()
  }
}

/** The module that owns each layer's file format, and with it the right to supply its editor. */
export const DOCUMENT_EDITOR_OWNERS: Readonly<Record<DocumentEditorLayer, string>> = {
  canvas: "amby.canvas",
  sketch: "amby.excalidraw",
}

interface DocumentEditorEntry {
  moduleId: string
  Component: React.ComponentType<DocumentEditorProps>
  load: DocumentEditorContribution["load"]
}

export class DocumentEditorRegistry extends ObservableRegistry {
  private editors = new Map<DocumentEditorLayer, DocumentEditorEntry>()

  register(contribution: DocumentEditorContribution, moduleId: string): () => void {
    const { layer } = contribution
    if (DOCUMENT_EDITOR_OWNERS[layer] !== moduleId) {
      throw new Error(`Module "${moduleId}" cannot supply the editor of the "${layer}" layer.`)
    }
    let loading: ReturnType<DocumentEditorContribution["load"]> | null = null
    // Shared by the warmup and the first render. A failure is not kept.
    const load = () =>
      (loading ??= contribution.load().catch((error: unknown) => {
        loading = null
        throw error
      }))
    const createComponent = (): React.ComponentType<DocumentEditorProps> =>
      React.lazy(async () => {
        try {
          return await load()
        } catch (error) {
          // React keeps a rejected lazy component for good; a retry needs a new one.
          entry.Component = createComponent()
          throw error
        }
      })
    const entry: DocumentEditorEntry = { moduleId, Component: createComponent(), load }
    this.editors.set(layer, entry)
    this.notify()
    return () => {
      if (this.editors.get(layer) !== entry) return
      this.editors.delete(layer)
      this.notify()
    }
  }

  getComponent(layer: DocumentEditorLayer): React.ComponentType<DocumentEditorProps> | null {
    return this.editors.get(layer)?.Component ?? null
  }

  /** Loads the editor's code before a document of its layer is opened. */
  async preload(layer: DocumentEditorLayer): Promise<void> {
    await this.editors.get(layer)?.load()
  }

  unregisterAllForModule(moduleId: string): void {
    let changed = false
    for (const [layer, entry] of Array.from(this.editors)) {
      if (entry.moduleId !== moduleId) continue
      this.editors.delete(layer)
      changed = true
    }
    if (changed) this.notify()
  }

  clear(): void {
    if (this.editors.size === 0) return
    this.editors.clear()
    this.notify()
  }
}

export class WorkspaceEventRegistry {
  private pathsMovedListeners = new Set<{ listener: PathsMovedListener; moduleId: string }>()

  onPathsMoved(listener: PathsMovedListener, moduleId: string): () => void {
    const entry = { listener, moduleId }
    this.pathsMovedListeners.add(entry)
    return () => {
      this.pathsMovedListeners.delete(entry)
    }
  }

  emitPathsMoved(vault: string, changes: PathChange[]): void {
    for (const { listener } of this.pathsMovedListeners) {
      listener(vault, changes)
    }
  }

  unregisterAllForModule(moduleId: string): void {
    for (const entry of Array.from(this.pathsMovedListeners)) {
      if (entry.moduleId === moduleId) {
        this.pathsMovedListeners.delete(entry)
      }
    }
  }

  clear(): void {
    this.pathsMovedListeners.clear()
  }
}
