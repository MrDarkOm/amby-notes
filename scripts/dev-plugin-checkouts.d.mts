export interface DevPluginCheckout {
  id: string
  dir: string
  entry: string
  name?: string
  version?: string
  author?: string
}

export function resolveDevPluginCheckouts(
  root: string,
  env: { AMBY_DEV_PLUGINS?: string; AMBY_CREATIVE_DIR?: string },
  warn?: (message: string) => void,
): DevPluginCheckout[]
