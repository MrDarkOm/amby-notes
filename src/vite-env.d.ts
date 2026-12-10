/// <reference types="vite/client" />

declare module "virtual:amby-dev-plugins" {
  export const devPlugins: ReadonlyMap<
    string,
    {
      load: () => Promise<Record<string, unknown>>
      style: string
      tokens?: Record<string, import("@/lib/modules/types").PluginTokenDeclaration>
      metadata: { id: string; name?: string; version?: string; author?: string }
    }
  >
}
