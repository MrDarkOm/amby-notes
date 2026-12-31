import * as React from "react"
import { Puzzle } from "lucide-react"
import { errorType, logger } from "@/lib/logger"
import { guardEditorTarget, type EditorTarget } from "@/lib/modules/host/editor-targets"
import { moduleHost } from "@/lib/modules/host/module-host"
import type { PluginMenuItem, PluginNoteMenuContext } from "@/lib/modules/host/plugin-menus"
import { runPluginAction } from "./plugin-commands"

export interface PluginMenuEntry<Args extends unknown[]> {
  key: string
  title: string
  /** The plugin's own, or the puzzle: an item without one would not line up with its neighbours. */
  icon: React.ComponentType<{ className?: string }>
  run: (...args: Args) => void
}

function titleOf(item: PluginMenuItem & { moduleId: string }): string {
  try {
    return typeof item.title === "function" ? item.title() : item.title
  } catch (error) {
    logger.warn("module_host.title_failed", {
      moduleId: item.moduleId,
      errorType: errorType(error),
    })
    return item.id
  }
}

function useMenusVersion(): number {
  const registry = moduleHost.pluginMenus
  return React.useSyncExternalStore(
    (listener) => registry.subscribe(listener),
    () => registry.getVersion(),
  )
}

/** The items plugins add to the menu of one note. Asked when the menu is drawn. */
export function usePluginNoteMenu(context: PluginNoteMenuContext | null): PluginMenuEntry<[]>[] {
  useMenusVersion()
  if (!context) return []
  return moduleHost.pluginMenus.noteItems(context).map((item) => {
    const title = titleOf(item)
    const { key, moduleId, icon = Puzzle } = item
    return {
      key,
      title,
      icon,
      run: () =>
        void runPluginAction({ key, moduleId, title, run: () => item.run({ ...context }) }),
    }
  })
}

/** The items plugins add over selected text. The place is released when the work is done. */
export function usePluginSelectionMenu(): PluginMenuEntry<[text: string, target: EditorTarget]>[] {
  useMenusVersion()
  return moduleHost.pluginMenus.selectionItems().map((item) => {
    const title = titleOf(item)
    const { key, moduleId, icon = Puzzle } = item
    return {
      key,
      title,
      icon,
      run: (text, place) => {
        const target = guardEditorTarget(place, item.lifetime)
        void runPluginAction({
          key,
          moduleId,
          title,
          run: () => item.run({ noteId: target.noteId, text, target }),
        }).finally(target.release)
      },
    }
  })
}
