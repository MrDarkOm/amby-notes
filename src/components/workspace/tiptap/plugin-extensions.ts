import {
  Extension,
  flattenExtensions,
  getExtensionField,
  inputRulesPlugin,
  isExtensionRulesEnabled,
  pasteRulesPlugin,
  sortExtensions,
  type AnyExtension,
  type Editor,
  type EditorEvents,
  type InputRule,
  type KeyboardShortcutCommand,
  type PasteRule,
} from "@tiptap/core"
import { keymap } from "@tiptap/pm/keymap"
import { Plugin, PluginKey } from "@tiptap/pm/state"

const SCHEMA_REBUILD_FIELDS = [
  "addGlobalAttributes",
  "extendNodeSchema",
  "extendMarkSchema",
  "addCommands",
  "dispatchTransaction",
  "transformPastedHTML",
  "addDecorations",
] as const

const DEFAULT_EXTENSION_PRIORITY = 100
const BOUNDARY_NAME_PREFIX = "ambyPluginBoundary"
const boundaryKeys = new Map<number, PluginKey>()

function boundaryKey(priority: number): PluginKey {
  let key = boundaryKeys.get(priority)
  if (!key) {
    key = new PluginKey(`${BOUNDARY_NAME_PREFIX}${priority}`)
    boundaryKeys.set(priority, key)
  }
  return key
}

function extensionPriority(extension: AnyExtension): number {
  return getExtensionField<number | undefined>(extension, "priority") || DEFAULT_EXTENSION_PRIORITY
}

/**
 * Tiptap builds ProseMirror plugins in `sortExtensions([...extensions].reverse())` order: higher
 * priority first, and for equal priority the extension registered later first. A runtime
 * extension registered after the editor exists has to land exactly where Tiptap would have put it
 * had it been present at creation.
 *
 * Each returned extension contributes one inert plugin that marks the point just in front of
 * every built-in extension of one priority. Pass the editor's own extensions (the ones present at
 * creation) and add the result to them.
 */
export function createPluginBoundaryExtensions(base: readonly AnyExtension[]): AnyExtension[] {
  const priorities = new Set<number>([DEFAULT_EXTENSION_PRIORITY])
  for (const extension of flattenExtensions([...base])) {
    priorities.add(extensionPriority(extension))
  }
  return [...priorities].map((priority) =>
    Extension.create({
      name: `${BOUNDARY_NAME_PREFIX}${priority}`,
      // Just above its own priority: after everything above it, before everything at it.
      priority: priority + 0.5,
      addProseMirrorPlugins() {
        return [new Plugin({ key: boundaryKey(priority), ambyPluginBoundary: priority })]
      },
    }),
  )
}

function boundaryPriority(plugin: Plugin): number | null {
  const value = (plugin.spec as { ambyPluginBoundary?: unknown }).ambyPluginBoundary
  return typeof value === "number" ? value : null
}

/**
 * Rebuilds the plugin list of `plugins` so that every plugin of `applied` sits where Tiptap would
 * have built it. Without boundary markers (an editor created without them) a runtime extension
 * goes in front of the existing plugins, and only one below the default priority goes last.
 */
function placeRuntimePlugins(
  plugins: readonly Plugin[],
  applied: readonly AppliedRuntimeExtension[],
): Plugin[] {
  const runtimePlugins = new Set<Plugin>()
  for (const entry of applied) for (const plugin of entry.plugins) runtimePlugins.add(plugin)
  const base = plugins.filter((plugin) => !runtimePlugins.has(plugin))

  const boundaries: Array<{ priority: number; index: number }> = []
  base.forEach((plugin, index) => {
    const priority = boundaryPriority(plugin)
    if (priority !== null) boundaries.push({ priority, index })
  })

  const byExtension = new Map(applied.map((entry) => [entry.extension, entry]))
  const ordered = sortExtensions(applied.map((entry) => entry.extension).reverse())
  const front: Plugin[] = []
  const end: Plugin[] = []
  const after = new Map<number, Plugin[]>()
  for (const extension of ordered) {
    const entryPlugins = byExtension.get(extension)?.plugins ?? []
    const priority = extensionPriority(extension)
    if (boundaries.length === 0) {
      ;(priority >= DEFAULT_EXTENSION_PRIORITY ? front : end).push(...entryPlugins)
      continue
    }
    let anchor: { priority: number; index: number } | null = null
    for (const boundary of boundaries) {
      if (boundary.priority <= priority && (!anchor || boundary.priority > anchor.priority)) {
        anchor = boundary
      }
    }
    if (!anchor) {
      end.push(...entryPlugins)
      continue
    }
    const group = after.get(anchor.index) ?? []
    group.push(...entryPlugins)
    after.set(anchor.index, group)
  }

  const result: Plugin[] = [...front]
  base.forEach((plugin, index) => {
    result.push(plugin)
    const group = after.get(index)
    if (group) result.push(...group)
  })
  result.push(...end)
  return result
}

export interface ClassifiedPluginExtensions {
  /** Extensions that alter the ProseMirror schema or editor-level wiring and require a rebuild. */
  schemaExtensions: AnyExtension[]
  /** Extensions that only contribute runtime ProseMirror plugins, keymaps, rules or events. */
  runtimeExtensions: AnyExtension[]
}

export interface AppliedRuntimeExtension {
  extension: AnyExtension
  plugins: Plugin[]
  cleanup: () => void
}

/**
 * Returns true when a single flattened Tiptap extension requires rebuilding the editor
 * instance (schema nodes/marks, global attributes, schema hooks, commands, or view hooks).
 */
export function extensionNeedsSchemaRebuild(extension: AnyExtension): boolean {
  if (extension.type === "node" || extension.type === "mark") return true
  for (const field of SCHEMA_REBUILD_FIELDS) {
    if (getExtensionField(extension, field)) return true
  }
  return false
}

/**
 * Splits plugin-contributed Tiptap extensions into those that require a ProseMirror schema
 * rebuild and those that can be dynamically registered and unregistered on a live editor.
 */
export function classifyPluginTiptapExtensions(
  extensions: readonly AnyExtension[],
): ClassifiedPluginExtensions {
  if (extensions.length === 0) {
    return { schemaExtensions: [], runtimeExtensions: [] }
  }
  const schemaExtensions: AnyExtension[] = []
  const runtimeExtensions: AnyExtension[] = []

  for (const extension of extensions) {
    const flattened = flattenExtensions([extension])
    if (flattened.some((child) => extensionNeedsSchemaRebuild(child))) {
      schemaExtensions.push(extension)
    } else {
      runtimeExtensions.push(...flattened)
    }
  }

  return {
    schemaExtensions,
    runtimeExtensions: sortExtensions(runtimeExtensions),
  }
}

export function sameExtensionList(
  previous: readonly AnyExtension[],
  next: readonly AnyExtension[],
): boolean {
  if (previous.length !== next.length) return false
  for (let index = 0; index < previous.length; index += 1) {
    if (previous[index] !== next[index]) return false
  }
  return true
}

const LIFECYCLE_EVENTS = [
  ["onUpdate", "update"],
  ["onSelectionUpdate", "selectionUpdate"],
  ["onTransaction", "transaction"],
  ["onFocus", "focus"],
  ["onBlur", "blur"],
] as const

function instantiateRuntimeExtension(
  editor: Editor,
  extension: AnyExtension,
): { entry: AppliedRuntimeExtension; storage: Record<string, unknown> } {
  const addStorage = getExtensionField<() => Record<string, unknown>>(extension, "addStorage", {
    name: extension.name,
    options: extension.options,
  })
  const storage = addStorage ? addStorage() : {}
  const storageMap = editor.extensionStorage as unknown as Record<string, unknown>
  const hadStorage = Object.prototype.hasOwnProperty.call(storageMap, extension.name)
  if (!hadStorage) {
    storageMap[extension.name] = storage
  }

  const context = {
    name: extension.name,
    options: extension.options,
    storage,
    editor,
    type: null,
  }

  const plugins: Plugin[] = []

  const addKeyboardShortcuts = getExtensionField<() => Record<string, KeyboardShortcutCommand>>(
    extension,
    "addKeyboardShortcuts",
    context,
  )
  if (addKeyboardShortcuts) {
    const shortcuts = addKeyboardShortcuts()
    const bindings = Object.fromEntries(
      Object.entries(shortcuts).map(([shortcut, command]) => [shortcut, () => command({ editor })]),
    )
    if (Object.keys(bindings).length > 0) {
      plugins.push(keymap(bindings))
    }
  }

  const addInputRules = getExtensionField<() => InputRule[]>(extension, "addInputRules", context)
  if (isExtensionRulesEnabled(extension, editor.options.enableInputRules) && addInputRules) {
    const rules = addInputRules()
    if (rules && rules.length > 0) {
      const inputResult = inputRulesPlugin({ editor, rules })
      plugins.push(...(Array.isArray(inputResult) ? inputResult : [inputResult]))
    }
  }

  const addPasteRules = getExtensionField<() => PasteRule[]>(extension, "addPasteRules", context)
  if (isExtensionRulesEnabled(extension, editor.options.enablePasteRules) && addPasteRules) {
    const rules = addPasteRules()
    if (rules && rules.length > 0) {
      plugins.push(...pasteRulesPlugin({ editor, rules }))
    }
  }

  const addProseMirrorPlugins = getExtensionField<() => Plugin[]>(
    extension,
    "addProseMirrorPlugins",
    context,
  )
  if (addProseMirrorPlugins) {
    const pmPlugins = addProseMirrorPlugins()
    if (pmPlugins && pmPlugins.length > 0) {
      plugins.push(...pmPlugins)
    }
  }

  const unbindEvents: Array<() => void> = []
  for (const [field, eventName] of LIFECYCLE_EVENTS) {
    const handler = getExtensionField<(props: EditorEvents[typeof eventName]) => void>(
      extension,
      field,
      context,
    )
    if (handler) {
      editor.on(eventName, handler)
      unbindEvents.push(() => editor.off(eventName, handler))
    }
  }

  const onDestroy = getExtensionField<() => void>(extension, "onDestroy", context)

  const cleanup = () => {
    for (const unbind of unbindEvents) unbind()
    onDestroy?.()
    if (!hadStorage && storageMap[extension.name] === storage) {
      delete storageMap[extension.name]
    }
  }

  return { entry: { extension, plugins, cleanup }, storage }
}

/**
 * Incrementally synchronizes runtime-only plugin extensions on a live Tiptap editor without
 * rebuilding its schema, DOM, selection or undo history.
 *
 * Removed plugins are detached in their own `reconfigure` pass before newly added plugins
 * are registered so a reloaded plugin reusing the same `PluginKey` runs fresh `state.init()`.
 */
export function applyRuntimePluginExtensions(
  editor: Editor,
  previous: readonly AppliedRuntimeExtension[],
  nextExtensions: readonly AnyExtension[],
): AppliedRuntimeExtension[] {
  if (editor.isDestroyed) return []

  const previousByExt = new Map<AnyExtension, AppliedRuntimeExtension>()
  for (const entry of previous) {
    previousByExt.set(entry.extension, entry)
  }
  const nextSet = new Set<AnyExtension>(nextExtensions)

  const removed: AppliedRuntimeExtension[] = []
  for (const entry of previous) {
    if (!nextSet.has(entry.extension)) {
      removed.push(entry)
    }
  }

  const addedExtensions: AnyExtension[] = []
  for (const ext of nextExtensions) {
    if (!previousByExt.has(ext)) {
      addedExtensions.push(ext)
    }
  }

  if (removed.length === 0 && addedExtensions.length === 0) {
    return [...previous]
  }

  // Step 1: Detach removed plugins first so reloaded PluginKeys re-initialize cleanly.
  if (removed.length > 0) {
    const removedPlugins = new Set<Plugin>()
    for (const entry of removed) {
      entry.cleanup()
      for (const plugin of entry.plugins) removedPlugins.add(plugin)
    }
    if (removedPlugins.size > 0 && !editor.isDestroyed) {
      const remaining = editor.state.plugins.filter((plugin) => !removedPlugins.has(plugin))
      if (remaining.length !== editor.state.plugins.length) {
        const nextState = editor.state.reconfigure({ plugins: remaining })
        editor.view.updateState(nextState)
      }
    }
  }

  // Step 2: Instantiate and register newly added runtime extensions.
  const addedEntries = new Map<AnyExtension, AppliedRuntimeExtension>()
  const onCreateCallbacks: Array<() => void> = []

  for (const ext of addedExtensions) {
    const { entry, storage } = instantiateRuntimeExtension(editor, ext)
    addedEntries.set(ext, entry)
    const onCreate = getExtensionField<(props: { editor: Editor }) => void>(ext, "onCreate", {
      name: ext.name,
      options: ext.options,
      storage,
      editor,
      type: null,
    })
    if (onCreate) {
      onCreateCallbacks.push(() => onCreate({ editor }))
    }
  }

  const nextEntries = nextExtensions.map(
    (ext) => previousByExt.get(ext) ?? (addedEntries.get(ext) as AppliedRuntimeExtension),
  )

  // Step 3: place every runtime plugin (new and kept) where Tiptap would have built it. Plugin
  // state is keyed by plugin, so kept plugins keep theirs when only their position changes.
  if (!editor.isDestroyed) {
    const current = editor.state.plugins
    const placed = placeRuntimePlugins(current, nextEntries)
    if (
      placed.length !== current.length ||
      placed.some((plugin, index) => plugin !== current[index])
    ) {
      editor.view.updateState(editor.state.reconfigure({ plugins: placed }))
    }
  }

  for (const runOnCreate of onCreateCallbacks) {
    if (!editor.isDestroyed) runOnCreate()
  }

  return nextEntries
}

/**
 * Detaches all dynamically registered runtime plugin extensions from `editor` (e.g. on unmount).
 */
export function disposeRuntimePluginExtensions(
  editor: Editor | null,
  applied: readonly AppliedRuntimeExtension[],
): void {
  if (applied.length === 0) return
  const removedPlugins = new Set<Plugin>()
  for (const entry of applied) {
    entry.cleanup()
    for (const plugin of entry.plugins) removedPlugins.add(plugin)
  }
  if (!editor || editor.isDestroyed || removedPlugins.size === 0) return
  const remaining = editor.state.plugins.filter((plugin) => !removedPlugins.has(plugin))
  if (remaining.length !== editor.state.plugins.length) {
    const nextState = editor.state.reconfigure({ plugins: remaining })
    editor.view.updateState(nextState)
  }
}
