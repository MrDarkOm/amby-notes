import { isTauri } from "@/lib/storage"

/**
 * In development (`npm run dev`, `npm run tauri dev`, tests) and browser builds, official plugins
 * load from source using bundled registration. In packaged desktop builds, plugins are downloaded,
 * verified, published, and removed through the Rust package manager.
 */
export function isPackagedPluginInstall(): boolean {
  return !import.meta.env.DEV && isTauri()
}
