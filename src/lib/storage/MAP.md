# Storage boundary map

[storage.ts](../storage.ts) → [index.ts](index.ts). Icons and favorites use IPC or localStorage. [Crash recovery](staging-recovery-port.ts).

| Concern                                      | Owner                                                                                                                                                                                                                                                       |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Shared adapter API and types                 | [port.ts](port.ts), [types.ts](types.ts)                                                                                                                                                                                                                    |
| Domain-facing repositories                   | [notes-repository.ts](notes-repository.ts), [mutations-repository.ts](mutations-repository.ts), [history-repository.ts](history-repository.ts), [assets-repository.ts](assets-repository.ts), [settings-repository.ts](settings-repository.ts)              |
| Tauri implementation                         | [desktop-adapter.ts](desktop-adapter.ts), generated [bindings.ts](../bindings.ts)                                                                                                                                                                           |
| Browser implementation                       | [web-adapter.ts](web-adapter.ts), [web-adapter-core.ts](web-adapter-core.ts), [item-name.ts](item-name.ts) (`validate_item_name` rules), [metadata-names.ts](metadata-names.ts) (names Rust accepts). `webCreateDrawing` matches native collision suffixes. |
| Browser format/search/tree helpers           | [web-frontmatter.ts](web-frontmatter.ts), [web-search.ts](web-search.ts), [web-tree.ts](web-tree.ts), [web-metadata.ts](web-metadata.ts), [web-history.ts](web-history.ts)                                                                                  |
| Database boundary                            | [database-port.ts](database-port.ts), [database-types.ts](database-types.ts) — `propertyIds` omitted = all, [] = metadata. Browser lacks `supportsDatabaseKinds` and `supportsAgentGuide`.                                                                  |
| Templates and daily notes boundary           | [note-modules-port.ts](note-modules-port.ts) (Rust `src-tauri/src/commands/note_templates.rs`; the browser adapter refuses)                                                                                                                                 |
| Exact undo of rename / move / merge          | [undo-port.ts](undo-port.ts) (Rust `src-tauri/src/commands/undo.rs`; the browser adapter keeps no versions and offers no undo)                                                                                                                              |
| Creative workshop boundary                   | [project-port.ts](project-port.ts), [project-types.ts](project-types.ts) (generated types, `ProjectOperationError`)                                                                                                                                         |
| Errors, IPC results, path representation     | [operation-error.ts](operation-error.ts), [ipc-result.ts](ipc-result.ts), [storage-path.ts](storage-path.ts), [web-storage-error.ts](web-storage-error.ts)                                                                                                  |
| Debug operations                             | [debug-repository.ts](debug-repository.ts)                                                                                                                                                                                                                  |
| Development plugin folders and change events | [development-plugin-repository.ts](development-plugin-repository.ts)                                                                                                                                                                                        |
| Executable shared contract                   | [storage-contract.ts](storage-contract.ts), [storage-contract.test-support.ts](storage-contract.test-support.ts)                                                                                                                                            |

By area: `web-*-adapter.ts`, `facade-*.ts`.

Trace a change from repository → port → adapter →
[Rust commands](../../../src-tauri/src/commands/). Update both adapters' supported
behavior explicitly; browser localStorage cannot reproduce native filesystem,
watcher, dialog, history or trash guarantees. Do not infer desktop correctness
from a passing browser fallback test.

Read [vault format](../../../docs/vault-format.md) and
[native storage contract](../../../docs/native-storage-contract.md) for I/O changes.
Command/type changes require Rust Specta annotations, registration and regenerated
bindings through `npm run rust:test`.

Relation requests require the source `expectedRevision` and an `operationId`.
The same ID/payload replays a durable outcome without a second write; a new edit
needs a new ID. Results return raw-byte
`revisions` for the next queued edit. Results include `affectedNotes` as database/note ID pairs from
the successful durable write plan. `targetNoteIds` is the resulting value, not
the complete set of changed pages. Keep generated and domain-facing types aligned.

Two-way Relation property creation requires `operationId` and the source raw
`expectedManifestRevision`; cross-database pairs also require
`expectedTargetManifestRevision`. Read the current target revision through
`listDatabases`, which discovers raw manifest revisions in the native adapter.
The result includes `inversePropertyId` and `manifestRevisions`; replay returns
the same property IDs. Ordinary creation keeps its existing one-file contract.

Existing Relation configuration and conversion to/from Relation use one
`operationId` and `expectedRelatedManifestRevisions` for related databases,
read through `listDatabases`. Results include all written `manifestRevisions`.
The renderer submits one intent; Rust plans and journals reciprocal changes.

Workshop writes (`initWorkshop`, `completeWorkshop`, `createStory`, `createWorkshopSection`, `ensurePlotLinks`, …) take an
`operationId` per user intent: repeating the same call returns the recorded answer (`replayed: true`) and
never a second set, and the same ID with another payload is `operationIdReused`. Changes to a structure file
carry the `expectedWorkshopRevision` (or story revision) the caller last read. Paths in results are
vault-relative. The browser fallback lists nothing and refuses creation. `workshopImport` uses the same
generation guard for preview, apply, list and undo. Its browser fallback returns an explicit unsupported error.
All commands: [creative format](../../../docs/creative-format.md).
See [project backend map](../../../crates/amby-core/src/project/MAP.md).

Verification: [storage.test.ts](storage.test.ts), focused repository/port tests,
[ipc-vault-scope.test.ts](../ipc-vault-scope.test.ts), and relevant live/native
scenarios from [the tests map](../../../tests/MAP.md).

The port asks nothing and shows nothing: questions are [confirm()](../confirm.ts) and messages go to [their places](../../../docs/notices.md); only the pickers of a file and a folder (Rust `DialogExt`) stay system windows.

Backup catalog, verification and native folder-picker restore: [backup-repository.ts](backup-repository.ts), exported by `index.ts`; generated types are in `bindings.ts`. The browser refuses these filesystem operations.

The `amby` command on PATH (Settings → General): [cli-path-repository.ts](cli-path-repository.ts); connecting AI clients over MCP: [mcp-clients-repository.ts](mcp-clients-repository.ts). Both are exported by `index.ts` and unavailable in the browser. The CLI status response carries the resolved profile flag so [Command line settings](../../components/workspace/settings/settings-cli-path.tsx) can disable both sets of controls and skip MCP status loading in isolated profiles.

Start over (Settings → About): [start-over-port.ts](start-over-port.ts) calls the Rust `start_over` command directly (no repository forwarder per IPC-10) and is unavailable in the browser. The report carries the resolved profile’s isolation and per-item outcomes. [Settings](../../components/workspace/settings/settings-start-over.tsx) lists system items skipped in isolated profiles, preserves WebView preferences there, and asks the user to reopen the same test profile manually.

AI conversation persistence: [ai-chat-repository.ts](ai-chat-repository.ts) calls
generation-scoped native commands, refuses browser persistence and uses revisions
to prevent stale overwrites. Native storage is [ai/chats.rs](../../../src-tauri/src/ai/chats.rs).

Archive preview: `readArchivePreview(id, relativePath)` goes through `HistoryRepository` and the desktop adapter to Rust. It reads only the selected archived payload, without restoration; the browser adapter refuses filesystem archive access.

Local archive listing and restore both carry the workspace path from the panel or note. Rust checks it against the active vault under the mutation gate before resolving the relative entry identifier.

Workspace settings patches check the vault generation and original bytes before publication.
Native corrupt-file backups and metadata deletes require the caller's vault generation.

Global AI settings use compare-and-write through the settings repository and native app-data lock. Versioned AI migration/guarded rollback enter through the same boundary; the browser adapter refuses filesystem migration.

The global theme migration uses the same compare-and-write path and writes its
recovery copy through the app-data settings backup convention.
[Settings JSON helpers](settings-json.ts) preserve the legacy theme value verbatim.

Point refresh: `refreshVaultPaths(paths)` returns the tree patch and sync report for those paths only, or `null` when only a full `loadActiveVaultData` can decide (the browser adapter always returns `null`). Mutation results may carry `treePatch`; both are applied by [tree-patch.ts](../../components/workspace/tree-patch.ts).

Database layout upgrade: [database-layout-repository.ts](database-layout-repository.ts) exposes read-only scan and explicit conversion, both bound to the active backend generation.

Forwarding budget (IPC-10): [forwarding-budget.test.ts](forwarding-budget.test.ts) counts one-line `this.port().x()` forwarders in `*-repository.ts` and repository calls in `facade-*.ts`, and fails when either grows (and when it shrinks, asking to lower the base). A new capability is a port in the style of [database-port.ts](database-port.ts) / [project-port.ts](project-port.ts), not another forwarder through a repository and `index.ts`.

[Recovery drafts](recovery-drafts.ts) retain localStorage fallback, per-vault generations and SAVE-08 reporting.
[Property groups](property-groups-port.ts) return null in the browser. [Sync](sync-port.ts)
and [AI](ai-port.ts) own their command adapters. Existing domain imports re-export these ports.
[Plugins](plugin-port.ts), [updates](updater-port.ts), [app icon](app-icon-port.ts) expose named commands.
[Asset URLs](asset-url.ts) use the sync bridge while the converter loads.

The main window consumes validated CLI launch requests through `takeCliOpen`.
[CLI open hook](../../components/workspace/windows/use-cli-open-requests.ts)
uses the normal vault activation and note navigation flow.
