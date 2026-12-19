import type { VaultRecord } from "../workspace-picker"

/** The same private vault can be reported by Android under two owner-user aliases.
 * Prefer the active record in the UI and always pass its original path to storage. */
export function mobileVaultList(vaults: readonly VaultRecord[], currentPath: string | null) {
  const records = new Map<string, VaultRecord>()
  for (const vault of vaults) {
    const key = vault.path.replace(
      /^\/data\/user\/0\/(?=[^/]+\/no_backup\/Amby\/vaults\/)/u,
      "/data/data/",
    )
    const seen = records.get(key)
    if (
      !seen ||
      vault.path === currentPath ||
      (seen.path !== currentPath && seen.detached && !vault.detached)
    ) {
      records.set(key, vault)
    }
  }
  return [...records.values()]
}
