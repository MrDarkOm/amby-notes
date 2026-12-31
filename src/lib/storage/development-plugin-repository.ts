import { isTauri } from "@tauri-apps/api/core"
import { listen } from "@tauri-apps/api/event"
import { type PluginPackageError } from "../bindings"
import { commands } from "./ordered-commands"
import type { Result } from "./ipc-result"

export type { DevelopmentPlugin } from "../bindings"

export class DevelopmentPluginError extends Error {
  constructor(readonly code: string) {
    super(code)
    this.name = "DevelopmentPluginError"
  }
}

export const developmentPluginsSupported = isTauri

async function run<T>(operation: () => Promise<Result<T, PluginPackageError>>): Promise<T> {
  if (!developmentPluginsSupported()) throw new DevelopmentPluginError("UNSUPPORTED")
  const result = await operation()
  if (result.status === "error") throw new DevelopmentPluginError(result.error.code)
  return result.data
}

export const pickDevelopmentPlugin = () => run(commands.pickDevelopmentPlugin)
export const listDevelopmentPlugins = () =>
  developmentPluginsSupported()
    ? run(commands.listDevelopmentPlugins)
    : Promise.resolve({ enabled: false, plugins: [] })
export const connectDevelopmentPlugin = (token: string) =>
  run(() => commands.connectDevelopmentPlugin(token))
export async function reloadDevelopmentPlugin(id: string): Promise<void> {
  await run(() => commands.reloadDevelopmentPlugin(id))
}
export const disconnectDevelopmentPlugin = (id: string) =>
  run(() => commands.disconnectDevelopmentPlugin(id))

export const readDevelopmentPlugin = (id: string) =>
  developmentPluginsSupported()
    ? commands.readDevelopmentPlugin(id)
    : Promise.resolve({
        status: "error" as const,
        error: { code: "UNSUPPORTED", detail: "Development plugins require the desktop app" },
      })

export function onDevelopmentPluginsChanged(onChange: (id: string | null) => void) {
  return developmentPluginsSupported()
    ? listen<string | null>("amby:development-plugins-changed", ({ payload }) => onChange(payload))
    : Promise.resolve(() => {})
}
