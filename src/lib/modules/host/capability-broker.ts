import { readFile as storageReadFile, writeFile as storageWriteFile } from "@/lib/storage"
import type { ModuleManifest, ModulePermission } from "../types"
import { SecurityPermissionError, type ModuleHostContext } from "./sdk"

export function validateConfinedRelPath(relPath: string): string {
  const norm = relPath.replace(/\\/g, "/")
  if (
    !norm ||
    norm.startsWith("/") ||
    /^[a-zA-Z]:/.test(norm) ||
    norm.includes("../") ||
    norm === ".."
  ) {
    throw new Error(
      `Invalid vault-relative path: "${relPath}". Path traversal or absolute paths are rejected.`,
    )
  }
  return norm
}

export async function readVaultFile(context: ModuleHostContext, relPath: string): Promise<string> {
  if (!context.vault) {
    throw new Error(`Cannot read file "${relPath}": no workspace is currently open.`)
  }
  return storageReadFile(`${context.vault}/${validateConfinedRelPath(relPath)}`)
}

export async function writeVaultFile(
  context: ModuleHostContext,
  relPath: string,
  contents: string,
): Promise<void> {
  if (!context.vault) {
    throw new Error(`Cannot write file "${relPath}": no workspace is currently open.`)
  }
  await storageWriteFile(`${context.vault}/${validateConfinedRelPath(relPath)}`, contents)
}

/** Checks declared permissions for the community sandbox; plugins in the app window are not checked. */
export class CapabilityBroker {
  private readonly permissions: Set<ModulePermission>

  constructor(
    public readonly manifest: ModuleManifest,
    public readonly context: ModuleHostContext,
  ) {
    this.permissions = new Set(manifest.permissions)
  }

  hasPermission(permission: ModulePermission): boolean {
    return this.permissions.has(permission)
  }

  requirePermission(permission: ModulePermission): void {
    if (!this.hasPermission(permission)) {
      throw new SecurityPermissionError(permission, this.manifest.id)
    }
  }

  async readFile(relPath: string): Promise<string> {
    this.requirePermission("vault.read")
    return readVaultFile(this.context, relPath)
  }

  async writeFile(relPath: string, contents: string): Promise<void> {
    this.requirePermission("vault.write")
    await writeVaultFile(this.context, relPath, contents)
  }
}
