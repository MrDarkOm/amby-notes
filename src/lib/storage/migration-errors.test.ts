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
