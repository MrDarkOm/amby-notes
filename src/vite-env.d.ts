/// <reference types="vite/client" />

declare module "virtual:amby-dev-creative" {
  import type { ModuleDefinition } from "@/lib/modules/host/sdk"
  export const CREATIVE_MODULE_DEFINITION: ModuleDefinition | null
}

declare module "virtual:amby-dev-creative-style" {
  const css: string
  export default css
}
