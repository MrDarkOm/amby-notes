import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { APP_DATA_FILES, isAppDataName, isVaultMetaName, VAULT_META_FILES } from "./metadata-names"

const rust = readFileSync("src-tauri/src/app_data.rs", "utf8")
const listFile = /LIST_FILE: &str = "([^"]+)"/u.exec(
  readFileSync("src-tauri/src/plugin_development.rs", "utf8"),
)?.[1]

function rustList(name: string): string[] {
  const body = new RegExp(`const ${name}: &\\[&str\\] = &\\[([^\\]]*)\\]`, "u").exec(rust)?.[1]
  if (!body) throw new Error(`Rust list ${name} not found`)
  return body
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => (entry.endsWith("LIST_FILE") ? listFile! : entry.replace(/"/gu, "")))
}

describe("metadata names", () => {
  it("are the names Rust accepts", () => {
    expect(APP_DATA_FILES).toEqual(rustList("APP_DATA_FILES"))
    expect(VAULT_META_FILES).toEqual(rustList("VAULT_META_FILES"))
  })

  it("include sidecars and backups of damaged files, and nothing else", () => {
    expect(isAppDataName("notice-journal/0123456789abcdef.json")).toBe(true)
    expect(isAppDataName("settings.json.corrupt-1700000000000.json")).toBe(true)
    expect(isVaultMetaName("blocks/blk-1-a.json")).toBe(true)
    for (const name of ["", "/session.json", "../session.json", "blocks/../x.json", "other.json"]) {
      expect(isAppDataName(name)).toBe(false)
      expect(isVaultMetaName(name)).toBe(false)
    }
  })
})
