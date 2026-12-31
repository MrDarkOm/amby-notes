import { afterEach, expect, it, vi } from "vitest"
import { commands } from "../bindings"
import { DesktopAdapter } from "./desktop-adapter"

afterEach(() => vi.restoreAllMocks())

// The notice about a vault that did not open says which of these it was (`load-vault.ts`).
it.each(["vaultBusy", "vaultRecoveryRequired"] as const)(
  "keeps %s of a failed ID migration apart from a general failure",
  async (code) => {
    vi.spyOn(commands, "applyIdMigration").mockResolvedValue({
      status: "error",
      error: { code, detail: "" },
    })
    await expect(new DesktopAdapter().applyIdMigration("/v")).rejects.toMatchObject({ code })
  },
)

// `open-vault.ts` runs the ID migration for this refusal and only for this one.
it("tells a vault whose notes need IDs from a vault that did not open", async () => {
  vi.spyOn(commands, "loadVault").mockResolvedValue({
    status: "error",
    error: { code: "vaultNeedsIds", detail: "a note needs an identity written" },
  })
  await expect(new DesktopAdapter().loadVaultData("/v")).rejects.toMatchObject({
    code: "vaultNeedsIds",
  })
})
