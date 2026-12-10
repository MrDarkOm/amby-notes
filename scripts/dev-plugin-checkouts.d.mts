import type { PluginTokenDeclaration } from "../src/lib/modules/types"

export interface DevPluginCheckout {
  id: string
  dir: string
  entry: string
  tokens?: Record<string, PluginTokenDeclaration>
  name?: string
  version?: string
  author?: string
}

export function resolveDevPluginCheckouts(
  root: string,
  env: { AMBY_DEV_PLUGINS?: string; AMBY_CREATIVE_DIR?: string },
  warn?: (message: string) => void,
): DevPluginCheckout[]
