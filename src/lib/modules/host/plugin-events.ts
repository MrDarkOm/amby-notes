import { errorType, logger } from "@/lib/logger"
import { PluginApiError } from "./plugin-error"

export interface PluginNoteEvent {
  noteId: string
  /** From the root of the vault, with `/`. */
  path: string
}

export interface PluginEventMap {
  /** A note became the one in front: opened, or its tab was chosen. */
  noteOpened: PluginNoteEvent
  /** The text of a note reached the disk from the editor. */
  noteSaved: PluginNoteEvent
  /** Files were added, changed or removed, by Amby or by another program. */
  vaultChanged: { paths: string[] }
}

export type PluginEventName = keyof PluginEventMap

const EVENT_NAMES: ReadonlySet<string> = new Set<PluginEventName>([
  "noteOpened",
  "noteSaved",
  "vaultChanged",
])

interface Subscription {
  name: PluginEventName
  listener: (event: never) => unknown
  moduleId: string
}

/**
 * Tells plugins what has happened. Listeners run in a later task, so a slow or broken one can
 * neither delay nor undo what it is told about.
 */
export class PluginEventRegistry {
  private subscriptions = new Set<Subscription>()

  on<Name extends PluginEventName>(
    name: Name,
    listener: (event: PluginEventMap[Name]) => unknown,
    moduleId: string,
  ): () => void {
    if (!EVENT_NAMES.has(name)) {
      throw new PluginApiError("invalidArgument", `Unknown event "${name}"`)
    }
    if (typeof listener !== "function") {
      throw new PluginApiError("invalidArgument", "An event needs a listener")
    }
    const subscription: Subscription = { name, listener, moduleId }
    this.subscriptions.add(subscription)
    return () => {
      this.subscriptions.delete(subscription)
    }
  }

  emit<Name extends PluginEventName>(name: Name, event: PluginEventMap[Name]): void {
    const targets = [...this.subscriptions].filter((entry) => entry.name === name)
    if (targets.length === 0) return
    setTimeout(() => {
      for (const target of targets) {
        if (this.subscriptions.has(target)) void this.deliver(target, structuredClone(event))
      }
    }, 0)
  }

  private async deliver(target: Subscription, event: unknown): Promise<void> {
    try {
      await target.listener(event as never)
    } catch (error) {
      logger.warn("module_host.event_listener_failed", {
        moduleId: target.moduleId,
        errorType: errorType(error),
      })
    }
  }

  unregisterAllForModule(moduleId: string): void {
    for (const entry of [...this.subscriptions]) {
      if (entry.moduleId === moduleId) this.subscriptions.delete(entry)
    }
  }

  clear(): void {
    this.subscriptions.clear()
  }
}
