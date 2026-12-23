import type { StoragePort } from "./port"
import type { CredentialInfo, SettingsReadResult } from "./types"

export class SettingsRepository {
  constructor(private readonly port: () => StoragePort) {}

  async readGlobalRaw(file: string): Promise<string | null> {
    return this.port().readGlobalRaw(file)
  }

  async writeGlobalRaw(file: string, contents: string): Promise<void> {
    return this.port().writeGlobalRaw(file, contents)
  }

  async compareWriteGlobalRaw(
    file: string,
    expected: string | null,
    contents: string,
  ): Promise<boolean> {
    return this.port().compareWriteGlobalRaw(file, expected, contents)
  }

  async compareWriteWorkspaceConfig(
    expected: string | null,
    config: unknown,
    expectedGeneration: number | null,
  ): Promise<boolean> {
    let contents = JSON.stringify(config, null, 2)
    if (expected?.startsWith("\uFEFF")) contents = "\uFEFF" + contents
    if (expected?.endsWith("\n")) contents += "\n"
    const crlf = expected?.match(/\r\n/g)?.length ?? 0
    const lf = expected?.match(/\n/g)?.length ?? 0
    if (crlf > lf / 2) contents = contents.replace(/\n/g, "\r\n")
    return (
      contents === expected ||
      (await this.port().compareWriteWorkspaceConfig(expected, contents, expectedGeneration))
    )
  }

  async readVaultRaw(rel: string): Promise<string | null> {
    return this.port().readVaultRaw(rel)
  }

  async writeVaultRaw(
    rel: string,
    contents: string,
    expectedGeneration?: number | null,
  ): Promise<void> {
    return this.port().writeVaultRaw(rel, contents, expectedGeneration)
  }

  async readGlobalSettingsResult<T>(file: string): Promise<SettingsReadResult<T>> {
    let raw: string | null
    try {
      raw = await this.readGlobalRaw(file)
    } catch (err) {
      return { status: "unavailable", error: String(err) }
    }
    if (raw === null) return { status: "missing" }
    try {
      const data = JSON.parse(raw.replace(/^\uFEFF/, "")) as T
      return { status: "found", data }
    } catch (err) {
      return { status: "corrupt", raw, error: String(err) }
    }
  }

  async readVaultSettingsResult<T>(rel: string): Promise<SettingsReadResult<T>> {
    let raw: string | null
    try {
      raw = await this.readVaultRaw(rel)
    } catch (err) {
      return { status: "unavailable", error: String(err) }
    }
    if (raw === null) return { status: "missing" }
    try {
      const data = JSON.parse(raw.replace(/^\uFEFF/, "")) as T
      return { status: "found", data }
    } catch (err) {
      return { status: "corrupt", raw, error: String(err) }
    }
  }

  async backupGlobalSettings(file: string, raw: string): Promise<string> {
    const timestamp = Date.now()
    for (let offset = 0; offset < 10; offset++) {
      const name = `${file}.corrupt-${timestamp + offset}.json`
      if (await this.compareWriteGlobalRaw(name, null, raw)) return name
    }
    throw new Error("settingsBackupUnavailable")
  }

  async backupCorruptSettings(
    file: string,
    raw: string,
    backup: { scope: "global" } | { scope: "vault"; expectedGeneration: number | null },
  ): Promise<void> {
    try {
      if (backup.scope === "global") {
        // Global settings live in app data, independently of the active vault.
        await this.backupGlobalSettings(file, raw)
      } else {
        const backupName = `${file}.corrupt-${Date.now()}.json`
        await this.writeVaultRaw(backupName, raw, backup.expectedGeneration)
      }
    } catch {
      // Best-effort backup
    }
  }

  async loadGlobalJSON<T>(file: string, fallback: T): Promise<T> {
    const res = await this.readGlobalSettingsResult<T>(file)
    if (res.status === "found") return res.data
    if (res.status === "missing") return fallback
    if (res.status === "corrupt") {
      await this.backupCorruptSettings(file, res.raw, { scope: "global" })
      return fallback
    }
    throw new Error(`Failed to load global settings file ${file}: ${res.error}`)
  }

  async saveGlobalJSON(file: string, data: unknown): Promise<void> {
    await this.writeGlobalRaw(file, JSON.stringify(data, null, 2))
  }

  async loadVaultJSON<T>(rel: string, fallback: T, expectedGeneration: number | null): Promise<T> {
    const res = await this.readVaultSettingsResult<T>(rel)
    if (res.status === "found") return res.data
    if (res.status === "missing") return fallback
    if (res.status === "corrupt") {
      await this.backupCorruptSettings(rel, res.raw, { scope: "vault", expectedGeneration })
      return fallback
    }
    throw new Error(`Failed to load vault settings file ${rel}: ${res.error}`)
  }

  /**
   * `expectedGeneration` is the backend generation of the vault the caller decided to write for;
   * the backend refuses the write when another vault is active by then. `null`/omitted: no check
   * (a window that does not know the generation).
   */
  async saveVaultJSON(
    rel: string,
    data: unknown,
    expectedGeneration?: number | null,
  ): Promise<void> {
    await this.writeVaultRaw(rel, JSON.stringify(data, null, 2), expectedGeneration)
  }

  async globalFileMissing(file: string): Promise<boolean> {
    return (await this.readGlobalRaw(file)) === null
  }

  async vaultFileMissing(rel: string): Promise<boolean> {
    return (await this.readVaultRaw(rel)) === null
  }

  async storeAiCredential(credentialId: string, secret: string): Promise<void> {
    return this.port().storeAiCredential(credentialId, secret)
  }

  async deleteUnreferencedAiCredential(credentialId: string): Promise<boolean> {
    return this.port().deleteUnreferencedAiCredential(credentialId)
  }

  async deleteAiCredential(credentialId: string): Promise<void> {
    return this.port().deleteAiCredential(credentialId)
  }

  async inspectAiCredential(credentialId: string): Promise<CredentialInfo> {
    return this.port().inspectAiCredential(credentialId)
  }
}
