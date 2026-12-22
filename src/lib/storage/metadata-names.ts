/**
 * The names the renderer may use in app data and in `.amby/`. Rust refuses every other name
 * (`src-tauri/src/app_data.rs`); the browser adapter refuses the same ones, so a new file that was
 * not added there fails in browser development too. `metadata-names.test.ts` compares the lists.
 */
export const APP_DATA_FILES = [
  "workspaces.json",
  "settings.json",
  "ai-connections.json",
  "modules.json",
  "module-catalog.json",
  "plugin-registry-cache.json",
  "plugin-community-registry-cache.json",
  "plugin-development.json",
]

export const VAULT_META_FILES = [
  "workspace.json",
  "session.json",
  "graph-layout.json",
  "migrations/preset-own-v1/backup.json",
  "migrations/preset-own-v1/outcome.json",
]

/** The backup of a damaged file is allowed wherever the file is. */
function withoutCorruptSuffix(name: string): string {
  return name.replace(/\.corrupt-\d+\.json$/u, "")
}

export function isAppDataName(name: string): boolean {
  const file = withoutCorruptSuffix(name)
  return APP_DATA_FILES.includes(file) || /^notice-journal\/[0-9a-f]{16}\.json$/u.test(file)
}

export function isVaultMetaName(name: string): boolean {
  const file = withoutCorruptSuffix(name)
  return VAULT_META_FILES.includes(file) || /^blocks\/[A-Za-z0-9_-]{1,128}\.json$/u.test(file)
}
