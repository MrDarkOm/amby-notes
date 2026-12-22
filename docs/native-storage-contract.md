# Live storage contract

The AI contract exercises a read-only tool turn through real IPC against a
disposable loopback provider, including streamed events, search, reading and
sources. It also tests chat persistence, archive restore, revision conflicts and
per-vault consent. It does not certify a real cloud provider or Ollama model.

Run `npm run test:storage:live` on a desktop with Tauri prerequisites and WebView.
The command builds a frozen test page and launches an opt-in `native-contract`
binary with Tauri's custom asset protocol. It uses the production generated
commands, invoke handler, `DesktopAdapter`, Rust storage and real filesystem.
It does not use `vi.spyOn`, mocked invoke, a mock runtime, or browser fallback.

`src/lib/storage/storage-contract.ts` contains the identical semantic scenarios
used by browser Vitest and the native runner. Every native scenario gets its own
empty vault inside a uniquely generated temp directory. The test binary has its
own WebView profile and does not load the workspace UI or global user settings.
Rust closes the index before cleanup. Startup/report failures, timeout, assertion
failure and cleanup failure exit nonzero. The runner also requires a passing
structured report and saves `.release-evidence/native-contract.log`.

Covered: create/read/write/overwrite; nested notes and folder rename; spaces;
Russian, Ukrainian, Japanese and emoji; missing paths; note and rename collisions;
invalid rename paths; tree removal after deletion. Canvas and sketch creation checks
cover invalid names and suffixes beside existing notes, folders and drawings. Errors expose stable
`notFound`, `alreadyExists`, `invalidPath`, `operationFailed` categories while
retaining their original diagnostics. Quota/unavailable browser storage errors
retain their existing dedicated categories.

The theme migration scenario writes synthetic settings to isolated app data. It
checks an exact-byte backup, a format-2 library with the original selected ID,
legacy theme preservation on a later save, and completion detection on reload.

Four native-only scenarios additionally verify real `note-written` event delivery,
save persistence across vault reactivation, stale-revision rejection without
overwrite, history/recycle restoration, read-only archive preview with exact-byte preservation and payload path confinement, and read/write/delete traversal rejection.
Together with the four shared scenarios, all eight passed on Windows.

Desktop delegation tests remain separate and are explicitly labeled as mocked.
The native feature adds no production command or permission, and is not enabled
by the normal build command. Do not distribute a binary built with this feature.

Windows x64: passed on 2026-08-31 against the remaining-roadmap working tree.
The WebView emitted a Chrome class-unregister warning on exit; the contract and
temp-vault cleanup completed successfully. macOS: not run here. Linux: deferred.

This is a live storage contract, not evidence of a full React editor lifecycle,
installer acceptance, multi-window behavior, or manual production UI smoke.

`tests/native/database-contract.ts` adds a real database IPC scenario: two-way
Relation link, unlink and replacement report every written page, update inverse
queries immediately, publish the latest projection sequence and match a later
explicit rebuild. It checks that a stale source revision replay is rejected
without changing either note or the projection, returned revisions match raw
bytes, and consecutive edits use the returned source revision before a query
refresh. It also exercises durable operation-ID replay across vault activation,
payload mismatch rejection and a controlled crash window: all records are set to
journal backups, only the source publish remains applied, and a pending journal
triggers exact rollback before queries on activation. This is a synthetic
interrupted-state fixture using real IPC/files, not a process kill or power-loss
simulation. It uses the same disposable-vault runner; it does not assert
filesystem locking or elimination of all crash/OS races.

The same scenario checks reciprocal property creation: raw source/target
manifest revisions, same-ID replay before/after reactivation with the current
generation, stale-generation and changed-payload rejection, and a stale target
revision without writes. A controlled schema journal fixture leaves only the
source manifest published; activation restores both raw backups, rebuilds both
schema projections, remains idempotent on another activation, and rejects reuse
of the rolled-back operation ID. This is also synthetic interruption evidence,
not a process-kill or power-loss test. The browser adapter requires desktop
runtime for property creation, so browser-only testing cannot establish this
filesystem contract.

Existing Relation configuration/type conversion is covered by that same IPC
scenario: conversion of an empty field to a reciprocal Relation across databases
and within one database, stale related revision and changed-payload rejection
without writes, disconnection preserving the counterpart as a one-way property,
and completed conversion replay with the current generation after activation.
Version-2 schema journal interruption (one and three manifest steps), conditional
rollback after a read-only related schema changes, malformed YAML, legacy aliases
and metadata preservation have focused Rust coverage. The native interrupted-state
fixture above still exercises version-1 property creation. Manual dialog smoke
and Windows/Linux execution remain separate checks.

`tests/native/backup-contract.ts` lists and verifies a disposable pre-sync backup
through generated IPC, then rejects verification with a stale vault generation.
It does not automate the OS folder picker; restore copy, byte preservation and
interruption cases run in the Rust backup restore tests.

The native updater scenarios check the compiled release identity, the denial of
the generic plugin check with a downgrade flag, and that separate download and
install calls reach resource validation. They exercise the WebView permissions
using invalid update resource IDs, so no network request or installation occurs.

Database layout coverage also checks read-only v1 detection, explicit conversion through IPC, embedded template preservation and use, asset relocation without changing stored relative paths, and unique typed attachment filenames with original display names. All scenarios use disposable vaults.

## Browser limits

The shared scenarios give the same answer in both adapters for allocation of names, invalid paths, moves,
collisions and metadata files. The browser adapter keeps everything in `localStorage` and is for development.
These differences are intentional; a passing browser test says nothing about them:

| Area                                                    | Desktop                                                                                     | Browser                                                                                    |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Databases, hidden fields, plugin-facing Workshop writes | Rust; `propertyIds` omitted returns all fields, `[]` only metadata, a list the named fields | writes and queries are refused; the Workshop catalog is empty                              |
| Text export and import                                  | system dialog; the saved path, or `null` when cancelled                                     | a download; always `null`, so a caller cannot tell success from cancelling                 |
| Plugin packages and their files                         | verified and installed by Rust                                                              | unavailable; plugin settings are `moduleSettings` in `.amby/workspace.json` on both sides  |
| Metadata files                                          | exact list in `app_data.rs`, raw bytes on disk                                              | the same names (`metadata-names.ts`), text in `localStorage`, limited by the browser quota |
| File revisions, conflicts, watcher                      | raw-byte revisions, external changes reported                                               | one writer; `writeFile` returns an empty revision                                          |
| Archive, history, undo, recovery                        | restorable copies on disk                                                                   | refused or empty; nothing is deleted in place of an archive                                |
| Letter case and Unicode form of names                   | as the file system decides                                                                  | exact comparison                                                                           |

A new shared rule goes into `storage-contract.ts` first; it then runs in Vitest and in the real WebView.
