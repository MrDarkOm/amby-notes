# Durable data and mutation contract

This contract applies to note bodies, Canvas and Excalidraw documents, custom
properties, database manifests, bundle operations, migrations, and recovery.
`vault-format.md` and `markdown-compatibility.md` define the corresponding
formats. Implementations must preserve the guarantees below; a successful
unit test for a helper does not prove its production caller enforces them.

## Ownership and successful writes

Markdown, attachments, database manifests, and durable property sidecars belong
to the user. SQLite is a derived index and may be rebuilt without rewriting
those sources. A cache failure must remain distinguishable from a failed data
write. Removing a cache is never permission to remove durable sidecars.

A mutation reports success only after its durable writes have completed. It
must distinguish an external revision conflict, a failure before publication,
and an incomplete operation requiring recovery. Errors creating a required
history snapshot or recovery point stop the mutation before replacement.

Writes use the existing atomic replacement or no-replace creation helpers.
Preserve BOMs, line endings, unknown syntax, and bytes outside the intended
change. Property changes target the exact top-level YAML key and must not
alter a same-named nested key or block-scalar content.

## Revisions and editor state

Check the original file revision again at the publication boundary. An existing user file is
replaced through `atomic_fs::replace_bytes`, which holds `.amby/text-write.lock` and compares the
bytes the change was made from with the current ones just before the rename. The mutation gate of
the desktop does not stop the CLI, MCP or sync; this lock does. An operation over several files
holds it from its last check to its last write (`paths::hold_text_write`). The order is mutation
gate, database connection, text lock. A changed file is a conflict, or the edit is made again on
the new text; a rollback also restores only bytes the operation itself wrote. Watcher
fingerprints of new output bytes suppress self-events; they are not a check of
the original file. A serialized application mutation queue does not exclude
external programs, so history and explicit conflict handling remain necessary.
Path-based checks and a read followed by rename cannot promise perfect
cross-process compare-and-swap against arbitrary filesystem races.

Each completed save belongs to one document revision and vault generation. An
older response must not clear newer dirty state or discard a newer recovery
draft. External change or deletion of an unsaved document must remain visible
as a conflict without silently closing the document.

Live Preview editing is available only when the current source round-trips
byte-for-byte through the actual parser and serializer. Check at entry and
after source replacement, not only in diagnostics. Refusing Live Preview must
not serialize or save the incompatible source as a side effect.

## Multi-file operations and recovery

Before changing any target, perform read-only validation of the complete
operation, record the input revisions, and create durable recovery points.
Journal formats are versioned and old supported versions remain recoverable.
Publish each file atomically and record enough progress to detect already
applied writes after interruption. Update derived caches after durable sources.

Ordinary filesystems do not provide a transaction across independent files.
An operation must therefore finish, roll back safely, or remain explicitly
recoverable. A failed rollback is not a successful rollback. Preserve recovery
data and report the failure. Repeating recovery is idempotent; user edits made
after the operation must not be overwritten by an automatic rollback.

Treat journals as untrusted input. Validate every target and backup path, not
just the location of the journal JSON. Validate the entire plan before the first
write, including migration resume and rollback. A malformed or conflicted
pending operation must not silently disappear during vault activation.

Deletion has three user-selectable modes (application setting
`files.deleteMode`, default `system`). `system` sends the item to the operating
system trash and does not promise the internal archive's restore guarantees.
`vault` follows the vault-local, restorable `.amby/trash/` contract.
`permanent` keeps no copy and is always confirmed, even when ordinary delete
confirmation is off. A failed system or vault move must never fall back to
permanent deletion. Archive always uses `.amby/trash/`. Recovery must detect interrupted
trash operations and preserve unclassified payloads instead of deleting them.

## Security boundaries and verification

Rust validates paths and typed inputs independently of frontend checks.
Package identifiers, versions, staging locations, entry paths, and file sets
must be validated before installation, replacement, rollback, or removal.
Installed package metadata is not trusted simply because it is already on disk.

Module publication uses `modules/<id>/pending-publish.json` (format version 1).
The intent contains the staging handle, verified manifest, previous version
metadata (the recovery point), and the intended next metadata. It is written
before moving the staged directory. Publication then writes `versions.json`
atomically and removes the intent. A failed write retains both version files
and the intent; listing, opening, rollback, or another publish reconciles it.
Recovery validates paths, bytes and signatures again and refuses to overwrite
version metadata that matches neither the previous nor the intended state.
The same staging handle can complete an interrupted first install. After
completion, the existing rollback operation selects the retained previous
version. This journal does not yet coordinate the separate frontend registry.

Community plugins follow the Obsidian model (owner decision, 2026-12-07). Their
code runs in the main renderer with the same access as the app, and there is no
sandbox. The protection is consent: a warning at installation and a global
permission that is off by default and is checked in both Rust and TypeScript.
Safe mode stops official and community plugins. Do not describe any of this as
isolation. Community code must never run without that consent.
Verify the actual runtime under packaged CSP. Do not expand Tauri scopes or
disable CSP to pass tests.

Use isolated synthetic fixtures and controlled failure injection for write,
snapshot, publication, cache, rollback, and restart boundaries. Test-only
failure switches must not be enabled in production builds. Record unsupported
platform checks as unavailable, not passed.

## Isolated app-data profiles

A valid absolute debug `AMBY_APP_DATA_DIR` override or a native harness app-data
root selects an isolated profile. Settings disables changes to the `amby` command
on PATH and MCP client integrations. Rust refuses these mutations with
`isolatedProfile` before invoking the platform operations.

AI API keys and sync secrets use separate in-memory stores for the life of the
app process. They disappear on exit, while connection metadata can remain on
disk. Sign in again or re-enter an API key after reopening the profile.
Regular profiles use the existing OS credential services.

## Start over (Settings → About)

Start over removes only an explicit allow-list of Amby-owned data outside vaults so
the desktop application starts like a fresh install. Vault folders and everything
inside them—notes, attachments, databases, `.amby/history/`, `.amby/recovery/`,
`.amby/workspace.json`, `.amby/sync/`, and `.amby/ai/` (chats and consents)—are
never touched, even if a vault is located next to or inside the application data
root. Installed modules (`modules/`, `modules.json`, `module-catalog.json`, and
their corrupt backups) and any unknown entries in the application data root are
also preserved.

- **Preconditions:** Start over refuses if any recovery draft exists (in WebView
  `localStorage` or the active vault's `.amby/recovery/`), if any sync pass or
  vault/app-data write is in progress, or if any editing window fails to save its
  buffers to disk (a recovery draft alone is not sufficient). Rust acquires and
  holds `VaultContext::mutation_gate` from the final cross-window clean check
  through vault close and allow-list deletion so no window or CLI request writes
  in between.
- **Always removed:** `settings.json`, `workspaces.json` (and their corrupt
  backups), `notice-journal/<16-hex>.json`, `cli.json`, known files in `logs/`,
  Amby's own `amby` PATH integration (`cli_path.rs`), Amby's entries in MCP client
  configs (`mcp_clients.rs`: Claude Code, Codex, Cursor, Antigravity), and Amby's
  known preference keys in WebView `localStorage` (never `localStorage.clear()`,
  preserving module and unknown keys).
- **Never removed:** keys saved by plugins (`com.ambynotes.plugins` OS keychain entries): they belong
  to the plugins, which are the only ones that know their names.
- **Optional (checkboxes):**
  - _Sync account on this device_ (default ON): local sign-out only—deletes
    `sync-connection.json` and `com.ambynotes.sync` OS keychain entries
    (`credentials`, `account-key`, `device-token`); the server account stays.
  - _AI connections_ (default ON): deletes `ai-connections.json` (and corrupt
    backups), referenced `com.ambynotes.ai` OS keychain entries, `claude.lock`,
    and provider sign-in/config files in `<app_root>/claude/` and
    `<app_root>/codex/` (with best-effort local CLI logout).
  - _Chat history_ (nested under _AI connections_, default ON; disabled and
    unchecked when parent is unchecked): removes only provider session/history
    files inside `<app_root>/claude/` (`projects/`, `history.jsonl`, `sessions/`,
    `session-env/`, `transcripts/`, `file-history/`, `todos/`) and
    `<app_root>/codex/` (`sessions/`, `archived_sessions/`, `history.jsonl`,
    `sqlite/`, `state_*.sqlite*`, `logs_*.sqlite*`). Vault-local AI chats always
    stay.
  - _Backups made before the first sync_ (default OFF): deletes `<app_root>/backups/`
    only when explicitly checked.
- **Isolated profiles:** The debug app-data override and both native harnesses
  run the same file cleanup against their resolved app-data root, including logs
  within that root. System PATH, MCP entries, and any selected OS keychain items
  are reported as `skippedIsolated`. In-memory secrets are discarded when the
  app process exits. Provider CLI logout uses the provider homes
  inside the resolved root. Start over preserves WebView preferences because the
  WebView may share its storage with another copy of Amby. The result lists
  skipped items and asks the user to reopen the same test profile manually.
  Tauri's automatic bundle relaunch cannot guarantee it carries the profile
  environment.
- **Safety:** Deletion never follows symlinks out of Amby's roots, refuses any
  path overlapping a known vault, continues past individual item failures, and
  returns a per-item report without exposing raw OS error text.
