import type * as React from "react"
import { errorType, logger } from "@/lib/logger"
import type { EditorTarget } from "./editor-targets"
import { ObservableRegistry } from "./observable-registry"
import { PluginApiError } from "./plugin-error"
import { pluginScopedId } from "./plugin-ids"

export interface PluginNoteMenuContext {
  noteId: string
  /** From the root of the vault, with `/`. */
  path: string
}

export interface PluginSelectionMenuContext {
  noteId: string
  /** The selected text, without formatting. */
  text: string
  /** The end of the selection, to insert text after it. The host releases it after `run`. */
  target: EditorTarget
}

interface PluginMenuItemBase {
  /** Unique inside the plugin and the menu. */
  id: string
  /** Read each time it is shown, so a function can answer in the current language. */
  title: string | (() => string)
  icon?: React.ComponentType<{ className?: string }>
}

export interface PluginNoteMenuItem extends PluginMenuItemBase {
  /** The menu of a note: in the file tree and "⋯" of the open note. */
  place: "note"
  /** Read before the menu is shown; an item without it is always there. */
  isVisible?: (context: PluginNoteMenuContext) => boolean
  run: (context: PluginNoteMenuContext) => void | Promise<void>
}

export interface PluginSelectionMenuItem extends PluginMenuItemBase {
  /** The toolbar over selected text in Live Preview. */
  place: "selection"
  run: (context: PluginSelectionMenuContext) => void | Promise<void>
}

export type PluginMenuItem = PluginNoteMenuItem | PluginSelectionMenuItem

export type RegisteredPluginMenuItem<Item extends PluginMenuItem = PluginMenuItem> = Item & {
  key: string
  moduleId: string
  /** Aborted when the plugin is turned off. */
  lifetime: AbortSignal
}

const MAX_ITEMS_PER_PLUGIN = 20

export class PluginMenuRegistry extends ObservableRegistry {
  private items = new Map<string, RegisteredPluginMenuItem>()

  register(item: PluginMenuItem, moduleId: string, lifetime: AbortSignal): () => void {
    if (item.place !== "note" && item.place !== "selection") {
      throw new PluginApiError("invalidArgument", "Unknown menu")
    }
    if (typeof item.run !== "function") {
      throw new PluginApiError("invalidArgument", `Menu item "${item.id}" has no run()`)
    }
    const key = `${pluginScopedId(moduleId, item.id)}@${item.place}`
    if (this.items.has(key)) {
      throw new PluginApiError("invalidArgument", `Menu item "${item.id}" is already registered`)
    }
    const own = [...this.items.values()].filter((entry) => entry.moduleId === moduleId)
    if (own.length >= MAX_ITEMS_PER_PLUGIN) throw new PluginApiError("tooLarge", "Too many items")
    const entry = { ...item, key, moduleId, lifetime } as RegisteredPluginMenuItem
    this.items.set(key, entry)
    this.notify()
    return () => {
      if (this.items.get(key) !== entry) return
      this.items.delete(key)
      this.notify()
    }
  }

  noteItems(context: PluginNoteMenuContext): RegisteredPluginMenuItem<PluginNoteMenuItem>[] {
    return [...this.items.values()].filter(
      (item): item is RegisteredPluginMenuItem<PluginNoteMenuItem> => {
        if (item.place !== "note") return false
        try {
          return item.isVisible?.({ ...context }) ?? true
        } catch (error) {
          logger.warn("module_host.menu_item_failed", {
            moduleId: item.moduleId,
            errorType: errorType(error),
          })
          return false
        }
      },
    )
  }

  selectionItems(): RegisteredPluginMenuItem<PluginSelectionMenuItem>[] {
    return [...this.items.values()].filter(
      (item): item is RegisteredPluginMenuItem<PluginSelectionMenuItem> =>
        item.place === "selection",
    )
  }

  unregisterAllForModule(moduleId: string): void {
    let changed = false
    for (const [key, entry] of [...this.items]) {
      if (entry.moduleId !== moduleId) continue
      this.items.delete(key)
      changed = true
    }
    if (changed) this.notify()
  }

  clear(): void {
    if (this.items.size === 0) return
    this.items.clear()
    this.notify()
  }
}
