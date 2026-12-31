import { afterEach, describe, expect, it, vi } from "vitest"
import { commands } from "../bindings"
import { DesktopAdapter } from "./desktop-adapter"
import { SettingsRepository } from "./settings-repository"

describe("vault-meta writes are bound to the vault generation (IPC-11)", () => {
  afterEach(() => vi.restoreAllMocks())

  it("passes the generation the caller captured to the backend", async () => {
    const write = vi
      .spyOn(commands, "writeVaultMeta")
      .mockResolvedValue({ status: "ok", data: null })
    const adapter = new DesktopAdapter()
    await adapter.writeVaultRaw("session.json", "{}", 7)
    await adapter.writeVaultRaw("session.json", "{}")
    expect(write).toHaveBeenNthCalledWith(1, "session.json", "{}", 7)
    expect(write).toHaveBeenNthCalledWith(2, "session.json", "{}", null)
  })

  it("surfaces a stale-generation refusal", async () => {
    vi.spyOn(commands, "writeVaultMeta").mockResolvedValue({
      status: "error",
      error: { code: "failed", detail: "vaultGenerationConflict" },
    })
    await expect(new DesktopAdapter().writeVaultRaw("session.json", "{}", 6)).rejects.toBeDefined()
  })

  it("uses the generation captured before reading a corrupt settings file", async () => {
    let activeGeneration = 6
    const raw = "\uFEFF{\r\n"
    vi.spyOn(commands, "readVaultMeta").mockImplementation(async () => {
      activeGeneration = 7
      return { status: "ok", data: raw }
    })
    const write = vi.spyOn(commands, "writeVaultMeta").mockResolvedValue({
      status: "error",
      error: { code: "failed", detail: "vaultGenerationConflict" },
    })
    const adapter = new DesktopAdapter()
    const repository = new SettingsRepository(() => adapter)

    await expect(repository.loadVaultJSON("session.json", {}, activeGeneration)).resolves.toEqual(
      {},
    )
    expect(activeGeneration).toBe(7)
    expect(write).toHaveBeenCalledExactlyOnceWith(
      expect.stringMatching(/^session\.json\.corrupt-\d+\.json$/),
      raw,
      6,
    )
  })

  it("passes the generation to deletion and surfaces a stale-generation refusal", async () => {
    const remove = vi.spyOn(commands, "deleteVaultMeta").mockResolvedValue({
      status: "error",
      error: { code: "failed", detail: "vaultGenerationConflict" },
    })
    await expect(new DesktopAdapter().deleteVaultMeta("session.json", 6)).rejects.toThrow(
      "vaultGenerationConflict",
    )
    expect(remove).toHaveBeenCalledExactlyOnceWith("session.json", 6)
  })
})
