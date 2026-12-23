import { describe, expect, it } from "vitest"

const bindings = import.meta.glob("./bindings.ts", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>

const source = bindings["./bindings.ts"]

describe("vault-scoped IPC bindings", () => {
  it("keeps candidate roots only on activation commands", () => {
    expect(source).toContain(
      "loadVault: (vaultPath: string, assignIds: boolean, options?: InvokeOptions) =>",
    )
    expect(source).toContain("inspectIdMigrations: (vaultPath: string, options?: InvokeOptions) =>")
    expect(source).toContain("applyIdMigration: (vaultPath: string, options?: InvokeOptions) =>")

    for (const command of [
      "listFiles",
      "readNote",
      "writeNote",
      "searchNotes",
      "getLinkGraph",
      "createNote",
      "moveItem",
      "renameItem",
      "deleteItem",
      "startVaultWatcher",
      "importAsset",
      "importAssetBytes",
    ]) {
      const match = source.match(new RegExp(`\\b${command}: \\(([^)]*)\\) =>`))
      expect(match, `expected command binding for ${command}`).not.toBeNull()
      expect(match![1]).not.toContain("vaultPath")
    }
  })
})
