import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"

const syncAuth = readFileSync(new URL("./areas/sync-auth.css", import.meta.url), "utf8")
const syncAccount = readFileSync(new URL("./areas/sync-account.css", import.meta.url), "utf8")

describe("sync narrow container layouts", () => {
  it("clears the row label flex-basis when the auth row stacks vertically", () => {
    const start = syncAuth.indexOf("@container (max-width: 480px)")
    expect(start).toBeGreaterThanOrEqual(0)
    const block = syncAuth.slice(start)
    expect(block).toMatch(
      /\.sync-auth-card\s+\.settings-row\s*>\s*div:first-child\s*\{[^}]*flex:\s*none;[^}]*width:\s*100%;/su,
    )
  })

  it("wraps the vault header based on card width rather than viewport width", () => {
    expect(syncAccount).toMatch(/\.sync-vault-card\s*\{[^}]*container-type:\s*inline-size;/su)
    expect(syncAccount).not.toMatch(/@media\s*\(max-width:\s*520px\)/u)
    expect(syncAccount).toMatch(
      /@container \(max-width: 520px\)[\s\S]*?\.sync-vault-heading > button\s*\{[^}]*width: 100%;/u,
    )
    const containerBlocks = [...syncAccount.matchAll(/@container\s*\(max-width:\s*520px\)\s*\{/gu)]
    expect(containerBlocks.length).toBeGreaterThanOrEqual(1)
    expect(syncAccount).toMatch(
      /@container\s*\(max-width:\s*520px\)[\s\S]*?\.sync-vault-heading\s*\{[^}]*flex-wrap:\s*wrap;/su,
    )
    expect(syncAccount).toMatch(
      /@container\s*\(max-width:\s*520px\)[\s\S]*?\.sync-vault-actions\s*\{[^}]*width:\s*100%;[^}]*margin-left:\s*0;[^}]*justify-content:\s*space-between;/su,
    )
  })
})
