import { ObservableRegistry } from "./observable-registry"
import { PluginApiError } from "./plugin-error"

export interface PluginCommand {
  /** Unique inside the plugin; the host adds the plugin's ID. */
  id: string
  /** Read each time it is shown, so a function can answer in the current language. */
  title: string | (() => string)
  icon?: React.ComponentType<{ className?: string }>
  /**
   * A wish such as "Mod+Shift+D" (Mod is ⌘ on macOS, Ctrl elsewhere). It is left out while the
   * person or another plugin uses the same keys; people can change it in Settings.
   */
  defaultShortcut?: string
  /** Read before the command is shown or run; a command without it is always enabled. */
  isEnabled?: () => boolean
  run: () => void | Promise<void>
}

export interface RegisteredPluginCommand extends PluginCommand {
  /** `<pluginId>:<id>`: the key of the person's own shortcut. */
  key: string
  moduleId: string
}

const LOCAL_ID = /^[a-z0-9][a-z0-9._-]{0,63}$/i
const MAX_COMMANDS_PER_PLUGIN = 100
const KEY =
  "(?:[A-Z]|F(?:[1-9]|1[0-2])|Space|Enter|ArrowUp|ArrowDown|ArrowLeft|ArrowRight|Comma|Period|Slash|Semicolon|Quote|BracketLeft|BracketRight|Backslash|Minus|Equal|Backquote)"
/** Function keys alone, or Mod/Ctrl with at least one more modifier: single ⌘-keys are the app's. */
const DEFAULT_SHORTCUT = new RegExp(
  `^(?:(?:Alt\\+)?(?:Shift\\+)?F(?:[1-9]|1[0-2])|(?:Mod\\+Ctrl\\+(?:Alt\\+)?(?:Shift\\+)?|(?:Mod|Ctrl)\\+(?:Alt\\+Shift\\+|Alt\\+|Shift\\+))${KEY})$`,
)
/** Keys the system, the web view or every editor gives a meaning of their own. */
const RESERVED_DEFAULTS = new Set(["Mod+Shift+Z", "Mod+Shift+V", "Mod+Shift+I", "Mod+Alt+I"])

export function pluginCommandTitle(command: PluginCommand): string {
  return typeof command.title === "function" ? command.title() : command.title
}

export class PluginCommandRegistry extends ObservableRegistry {
  private commands = new Map<string, RegisteredPluginCommand>()

  register(command: PluginCommand, moduleId: string): () => void {
    if (!LOCAL_ID.test(command.id)) {
      throw new PluginApiError("invalidArgument", `Invalid command id "${command.id}"`)
    }
    if (typeof command.run !== "function") {
      throw new PluginApiError("invalidArgument", `Command "${command.id}" has no run()`)
    }
    const shortcut = command.defaultShortcut
    if (
      shortcut !== undefined &&
      (!DEFAULT_SHORTCUT.test(shortcut) || RESERVED_DEFAULTS.has(shortcut))
    ) {
      throw new PluginApiError("invalidArgument", `Default shortcut "${shortcut}" is not allowed`)
    }
    const key = `${moduleId}:${command.id}`
    if (this.commands.has(key)) {
      throw new PluginApiError("invalidArgument", `Command "${command.id}" is already registered`)
    }
    if (
      this.getAll().filter((entry) => entry.moduleId === moduleId).length >= MAX_COMMANDS_PER_PLUGIN
    ) {
      throw new PluginApiError("tooLarge", "Too many commands")
    }
    const entry: RegisteredPluginCommand = {
      ...command,
      isEnabled: command.isEnabled?.bind(command),
      run: command.run.bind(command),
      key,
      moduleId,
    }
    this.commands.set(key, entry)
    this.notify()
    return () => {
      if (this.commands.get(key) !== entry) return
      this.commands.delete(key)
      this.notify()
    }
  }

  getAll(): RegisteredPluginCommand[] {
    return [...this.commands.values()]
  }

  unregisterAllForModule(moduleId: string): void {
    const own = this.getAll().filter((entry) => entry.moduleId === moduleId)
    for (const { key } of own) this.commands.delete(key)
    if (own.length) this.notify()
  }
}
