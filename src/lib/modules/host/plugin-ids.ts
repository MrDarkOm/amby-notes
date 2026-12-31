import { PluginApiError } from "./plugin-error"

/** A panel or a kind of tab of a plugin: `<pluginId>:<id the plugin chose>`. */
export type PluginScopedId = `${string}:${string}`

const LOCAL_ID = /^[a-z0-9][a-z0-9._-]{0,63}$/i

export function isPluginScopedId(id: string): id is PluginScopedId {
  return id.includes(":")
}

export function pluginScopedId(moduleId: string, id: string): PluginScopedId {
  if (typeof id !== "string" || !LOCAL_ID.test(id)) {
    throw new PluginApiError("invalidArgument", `Invalid id "${id}"`)
  }
  return `${moduleId}:${id}`
}

/** The plugin a scoped id belongs to. */
export function pluginOfScopedId(id: PluginScopedId): string {
  return id.slice(0, id.indexOf(":"))
}
