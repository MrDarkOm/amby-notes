// Every code the Rust side can send to the interface has a text, or is listed here with the reason
// why it needs none. The codes are read from the Rust sources, so a new one fails this test.
import { readFileSync, readdirSync, statSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import { SUPPORTED_LANGUAGES, loadLocale } from "@/locales/resources"
import { KNOWN_SYNC_ERROR_CODES } from "./sync-errors"

const root = fileURLToPath(new URL("../../../", import.meta.url))

const rustFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = `${dir}${name}`
    if (statSync(path).isDirectory()) return rustFiles(`${path}/`)
    return name.endsWith(".rs") && !/(_tests|test_support)\.rs$/u.test(name) ? [path] : []
  })

/** The product code of a file: an inline test module at its end is left out. */
const product = (path: string) => readFileSync(path, "utf8").split(/^#\[cfg\(test\)\]\nmod /mu)[0]

const found = (source: string, pattern: RegExp) =>
  [...source.matchAll(pattern)].map((match) => match[1])

const application = rustFiles(`${root}src-tauri/src/`).map(product).join("\n")
const clientErrors = product(`${root}sync/client/src/error.rs`)
const protocol = readFileSync(`${root}sync/proto/src/lib.rs`, "utf8")

const rustCodes = new Set([
  // `SyncError::new("…")` and its local shorthands.
  ...found(application, /(?:SyncError::new|\berr|\berror)\(\s*"([a-z0-9_]+)"/gu),
  // Refusals of the conflict store.
  ...found(application, /ConflictError::\w+(?:\(_\))? => "([a-z_]+)"/gu),
  // Codes written straight into the status of the sync of a vault.
  ...found(application, /(?:stopped\(Some|waiting\(failures, )\(?"([a-z_]+)"/gu),
  // The client's own codes (`ClientError::code`).
  ...found(clientErrors, /Self::\w+(?:\([^)]*\)| \{ \.\. \})? => "([a-z_]+)"/gu),
  // The codes of the server, which the client passes through.
  ...found(protocol.split("pub mod error_code")[1].split(/^\}/mu)[0], /&str = "([a-z_]+)"/gu),
])

/** Codes the backup panel words itself (`backups.errors.*`). */
const BACKUP_PANEL = [
  "backup_restore_changed",
  "backup_restore_incomplete",
  "backup_stale_vault",
  "backup_unsafe_destination",
]

/** Codes that show no text of their own. */
const WITHOUT_TEXT = [
  // The version history words its own failures.
  "invalid_item",
  "recovery_required",
  // "Reset secure storage" is offered on Android only; elsewhere it cannot be called.
  "unsupported",
  // Answers of the server to a request the app built wrongly or handles itself. The general
  // text with the code is what a person can report.
  "too_many_items",
  "duplicate_item",
  "bad_part",
  "method_not_allowed",
  "version_conflict",
  "commit_id_reused",
  "blob_exists",
  "parts_missing",
  "range_not_satisfiable",
  "unknown_blob",
]

describe("the codes Rust can send have texts", () => {
  it("reads the codes from every source", () => {
    for (const code of ["no_vault_open", "conflict_not_text", "internal", "cannot_decrypt"])
      expect(rustCodes).toContain(code)
    expect(rustCodes).toContain("unknown_blob")
  })

  it("knows every code, or says why not", () => {
    const excused = new Set([...BACKUP_PANEL, ...WITHOUT_TEXT])
    const missing = [...rustCodes].filter(
      (code) => !KNOWN_SYNC_ERROR_CODES.includes(code) && !excused.has(code),
    )
    expect(missing.sort()).toEqual([])
  })

  it("lists no exception that Rust no longer sends", () => {
    const stale = [...BACKUP_PANEL, ...WITHOUT_TEXT].filter((code) => !rustCodes.has(code))
    expect(stale).toEqual([])
  })

  it("has a text of each known code in every language", async () => {
    for (const language of SUPPORTED_LANGUAGES) {
      const { code } = language
      const dictionary = (await loadLocale(code)) as unknown as {
        sync: { errors: Record<string, string> }
        backups: { errors: Record<string, string> }
      }
      const untold = KNOWN_SYNC_ERROR_CODES.filter((known) => !dictionary.sync.errors[known])
      expect(untold, code).toEqual([])
      expect(
        BACKUP_PANEL.filter((known) => !dictionary.backups.errors[known]),
        code,
      ).toEqual([])
    }
  })
})
