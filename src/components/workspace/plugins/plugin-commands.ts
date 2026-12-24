import * as React from "react"
import i18n from "@/lib/i18n"
import { errorType, logger } from "@/lib/logger"
import { moduleHost } from "@/lib/modules/host/module-host"
import {
  pluginCommandTitle,
  type RegisteredPluginCommand,
} from "@/lib/modules/host/plugin-commands"
import { useAppNoticesStore } from "@/lib/notices/use-app-notices-store"
import { isCommandShortcut, matchesShortcut, type ShortcutBindings } from "../keyboard-shortcuts"
import { useSettingsStore } from "../use-settings-store"

interface ShortcutPrefs {
  shortcuts: ShortcutBindings
  pluginShortcuts: Record<string, string>
}

/**
 * The keys each command answers to now. The app's own shortcuts come first, then what the person
 * chose, then the wishes of the plugins; keys already taken leave a command without a shortcut.
 */
export function resolvePluginShortcuts(
  commands: readonly RegisteredPluginCommand[],
  { shortcuts, pluginShortcuts }: ShortcutPrefs,
): Map<string, string> {
  // Mod+P never reaches a plugin: the app keeps the web view's print window closed with it.
  const taken = new Set([...Object.values(shortcuts), "Mod+P"])
  const resolved = new Map<string, string>()
  const ordered = [...commands].sort((a, b) => (a.key < b.key ? -1 : 1))
  const assign = (key: string, binding: string | undefined) => {
    if (!binding || taken.has(binding)) return
    taken.add(binding)
    resolved.set(key, binding)
  }
  for (const { key } of ordered) {
    const chosen = pluginShortcuts[key]
    if (chosen && isCommandShortcut(chosen)) assign(key, chosen)
  }
  for (const { key, defaultShortcut } of ordered) {
    if (pluginShortcuts[key] === undefined) assign(key, defaultShortcut)
  }
  return resolved
}

/** One plugin that throws while it is asked must not break the window that asks. */
function commandState(command: RegisteredPluginCommand): { title: string; enabled: boolean } {
  try {
    return { title: pluginCommandTitle(command), enabled: command.isEnabled?.() ?? true }
  } catch (error) {
    logger.warn("module_host.command_failed", {
      moduleId: command.moduleId,
      errorType: errorType(error),
    })
    return { title: command.id, enabled: false }
  }
}

export async function runPluginCommand(command: RegisteredPluginCommand): Promise<void> {
  const { title, enabled } = commandState(command)
  if (enabled) await runPluginAction({ ...command, title })
}

/** Runs what the person chose; when it throws, a notice names it. */
export async function runPluginAction({
  key,
  moduleId,
  title,
  run,
}: {
  key: string
  moduleId: string
  title: string
  run: () => void | Promise<void>
}): Promise<void> {
  try {
    await run()
  } catch (error) {
    logger.warn("module_host.command_failed", { moduleId, errorType: errorType(error) })
    useAppNoticesStore.getState().post({
      id: `plugin-command:${key}`,
      level: "danger",
      titleKey: "notices.pluginCommand.title",
      params: { command: title },
      lineKey: "notices.pluginCommand.line",
    })
  }
}

/** Runs the plugin command these keys belong to. Called only after the app's own shortcuts. */
export function handlePluginShortcut(event: KeyboardEvent): boolean {
  const commands = moduleHost.pluginCommands.getAll()
  if (commands.length === 0) return false
  if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return false
  const bindings = resolvePluginShortcuts(commands, useSettingsStore.getState().prefs)
  const command = commands.find(({ key }) => {
    const binding = bindings.get(key)
    return binding !== undefined && matchesShortcut(event, binding)
  })
  if (!command) return false
  event.preventDefault()
  if (!event.repeat) void runPluginCommand(command)
  return true
}

export interface PluginCommandView {
  key: string
  title: string
  /** The plugin's name. */
  pluginName: string
  icon?: React.ComponentType<{ className?: string }>
  shortcut: string | null
  enabled: boolean
  isDefaultShortcut: boolean
  run: () => void
}

/** The commands of the running plugins, for search and Settings. Titles follow the language. */
export function usePluginCommands(): PluginCommandView[] {
  const registry = moduleHost.pluginCommands
  React.useSyncExternalStore(
    (listener) => registry.subscribe(listener),
    () => registry.getVersion(),
  )
  const prefs = useSettingsStore((state) => state.prefs)
  const commands = registry.getAll()
  const bindings = resolvePluginShortcuts(commands, prefs)
  return commands
    .map((command) => ({
      key: command.key,
      ...commandState(command),
      pluginName:
        moduleHost.getModuleDefinition(command.moduleId)?.manifest.name ?? command.moduleId,
      icon: command.icon,
      shortcut: bindings.get(command.key) ?? null,
      isDefaultShortcut: prefs.pluginShortcuts[command.key] === undefined,
      run: () => void runPluginCommand(command),
    }))
    .sort(
      (a, b) =>
        a.pluginName.localeCompare(b.pluginName, i18n.language) ||
        a.title.localeCompare(b.title, i18n.language),
    )
}
