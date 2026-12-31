import type { Result } from "@/lib/storage/ipc-result"
import { errorType, logger } from "@/lib/logger"
import { PluginApiError } from "./plugin-error"

export interface PluginSecretsApi {
  /** The saved value, or null. The system may ask the person to unlock its key store. */
  get: (name: string) => Promise<string | null>
  /** Up to 1280 characters. The name: letters, digits, `.`, `_`, `-`, up to 64 characters. */
  set: (name: string, value: string) => Promise<void>
  /** Removing a value that is not there is not an error. */
  remove: (name: string) => Promise<void>
}

/** The key store of the system; entries of different plugins are kept apart. */
export interface PluginSecretStore {
  get: (pluginId: string, name: string) => Promise<Result<string | null, string>>
  set: (pluginId: string, name: string, value: string) => Promise<Result<null, string>>
  remove: (pluginId: string, name: string) => Promise<Result<null, string>>
}

export function createPluginSecretsApi(gate: {
  moduleId: string
  /** Null where there is no key store (the browser build, Android). */
  store: PluginSecretStore | null
  /** Aborted when the plugin is turned off. */
  lifetime: AbortSignal
}): PluginSecretsApi {
  const run = async <T>(
    operation: (store: PluginSecretStore) => Promise<Result<T, string>>,
  ): Promise<T> => {
    if (gate.lifetime.aborted) throw new PluginApiError("cancelled", "The plugin was turned off")
    if (!gate.store) throw new PluginApiError("unavailable", "There is no key store here")
    let failure: string
    try {
      const result = await operation(gate.store)
      if (result.status === "ok") return result.data
      failure = result.error
    } catch (error) {
      failure = errorType(error)
    }
    if (failure === "invalidSecret") {
      throw new PluginApiError(
        "invalidArgument",
        "The name or the value of the secret is not allowed",
      )
    }
    logger.warn("module_host.plugin_secret_failed", {
      moduleId: gate.moduleId,
      errorType: failure,
    })
    throw new PluginApiError("failed", "The key store of the system could not be used")
  }
  const { moduleId } = gate
  return {
    get: (name) => run((store) => store.get(moduleId, name)),
    set: async (name, value) => {
      await run((store) => store.set(moduleId, name, value))
    },
    remove: async (name) => {
      await run((store) => store.remove(moduleId, name))
    },
  }
}
