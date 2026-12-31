# Vault format and compatibility policy

## Ownership and source of truth

Markdown files and attachments in the selected vault belong to the user and
remain the source of truth. Amby may rebuild its SQLite index from those files;
deleting the index must not delete or change notes.

Amby never writes `.obsidian/`, `.git/`, `.trash/`, or `assets/` while indexing.
Those directories, along with `.amby/`, are excluded from the note index.

## Attachments

New attachments of notes and databases get random names with a type prefix:
`img_<ULID>.png`, `pdf_<ULID>.pdf`, `audio_…`, `video_…` or `file_…`.
Import returns the original name for display; the file contents are not changed.
A super note uses its own `assets/`; an ordinary note uses the vault's
`assets/`. Existing attachments are not renamed on transition.

## `.amby/`

`.amby/` is Amby's per-vault metadata directory. It may contain:

- `notes.db` — rebuildable SQLite index for note metadata, links, tags, and
  search. It is never the only copy of note content.
- `blocks/<note-id>.json` — per-note UI block sidecars.
- `ai/chats/<ULID>.json` — versioned, device-local AI conversations. Unsupported or
  damaged files are retained without rewriting; removing a conversation moves its file
  to the vault-local trash. Conversations are not synchronised.
- `ai/consents.json` — versioned per-provider decisions on sending search results to
  cloud services; provider endpoints are represented by hashes. It stays on this device.
- `graph-layout.json` — version-1 layout of a locked link graph: `locked`, node
  positions keyed by node ID (`nodes: { id: [x, y] }`) and the view (`camera`).
  It is user state, not a cache; a missing, unlocked or unknown-version file only
  means the graph lays itself out freely.
- `properties/` — the look of note properties (sync plan, appendix З). The **value** of a
  property lives only in the YAML header of the note. Type, icon and options come from the
  template of basic properties in the application; a note's record keeps only the
  **differences** from it, by property name, and an `order` only after the user reordered.
  - `layout.json` — `{"groups":16,"hash":"blake3-first-hex","template":N,"version":1}`,
    read before the groups; another number of groups or version makes the properties
    read-only. It is written last by the migration and marks its end.
  - `prop_<x>.jsonl` — `<x>` is the first lowercase hexadecimal digit of BLAKE3 of the
    note's `amby-id`; at most 16 files, a file exists only if it has lines. JSON Lines: the
    first line `{"version":1}` (unknown fields are kept), then one line per note sorted by
    `id`: `{"hint":{"path":…},"id":…,"props":{"<name>":{"icon":…,"propertyType":…,
"settings":…}},"order":[…],"dismissedRenames":[[…,…]],"edited":…}` in compact JSON with keys in
    ascending byte order. `edited` (optional) is the Unix time in milliseconds of the last edit
    of the line; when sync meets a note edited differently on two devices, the later edit
    wins. An edit replaces, inserts or removes only its own line; every
    other line is copied byte for byte. A line that cannot be read is shown as read-only,
    the file is never written while it is there, and nothing is repaired automatically.
    `hint` is a hint for people and for rebinding, not a key.
  - `legacy_<x>.jsonl` — marks of edits made by an old version: `{"entry":…,"id":…,
"record":…}` (BLAKE3 hashes), same digit and same rules as `prop_<x>.jsonl`.
- `properties.json` — the first format of the same data (a list of properties with values
  per note). After the migration it is neither changed nor deleted so that old versions on
  other devices keep working; the new version reads it only to carry over their edits and
  never writes it. SQLite mirrors the properties for queries and can be rebuilt from the files.
- `property-ops/<operation-id>.json` — journal of an edit that touches both the header and
  the group (rename, create, delete, change of type). It exists only while the operation
  does; on opening the vault the device that began it finishes it. It stays on this device.
  A journal that cannot be read, is not an object or is of a newer version is never
  deleted: it is moved, byte for byte, into `property-ops/quarantine/` and reported with
  the `recovery:` notice of the vault opening.
- `property-backups/<note-id>/<operation-id>.json` — immutable versioned backups
  created when standalone note properties are removed while the note enters a
  database. Each file records the destination note ID, creation time, complete
  property values, and a completed outcome marker so recovery remains possible.
- `recovery/staging/` — stale atomic-write staging files (`.<name>.amby-tmp-<pid>-<n>`,
  `.amby-tmp-cli-<ULID>`) older than 24 hours, found outside `.amby/` and `.git/` when the vault
  opens or sync checks for interrupted writes. They are moved here with a no-replace rename, never deleted; `<id>.origin.txt` names the
  original relative path. Interrupted `create_new` copy fallback publications leave a locked sibling
  `.<name>.amby-tmp-<pid>-<n>.pub` record (recording target name, staging name, byte length, and
  SHA-256). Once the writer's process lock is released, reconciliation runs immediately before
  indexing or sync: if target matches the recorded complete digest, staging and record are cleaned
  up; otherwise target is never overwritten and the intact staging file is moved here immediately
  for an explicit decision. Files named by a pending structural journal stay for that journal.
  Sync never uploads or deletes staging files or `.pub` records, including `.amby-tmp-cli-<ULID>`;
  only this recovery moves them.
  The archive panel lists these entries (original path, recovery time from the ULID, size, a text
  preview). "Restore as a copy" writes the bytes next to the original path as `Name (recovered).ext`
  (`(recovered 2)`, …) with a no-replace write and keeps the entry; "Delete" removes one entry and its
  label after a confirmation and is the only deletion. Commands accept only the listed ULID.
- `recovery/` — versioned crash-recovery journal for editor and canvas drafts
  that have not reached the filesystem yet, keyed by stable note ID or canvas path.
  A note's entry may carry `baseRevision`, the revision (SHA-256 of the file bytes) of the file the
  draft was written over. The field is optional: entries without it open as before and nothing is
  claimed about them, and earlier versions of Amby ignore it. When it differs from the file's
  revision, the card of the found draft says that the file changed since. Taking a draft always
  keeps the file it replaces in history (`note-rewrite`).
- `recovery/database_relations/` — durable version-1 Relation journals and raw
  backups for cross-database writes. Completed outcomes remain available for
  operation-ID replay. Pending operations are fully validated and conditionally
  rolled back before the vault index loads; conflicting external edits, missing
  files, corrupt backups or unsafe paths block activation and retain recovery
  data. This namespace is excluded from editor draft TTL/quota cleanup and must
  not be discarded with SQLite. See [Relations](database-format.md#relations).
- `recovery/database_batches/` — version-1 journals and raw note backups of a
  database value batch (`planned` / `inProgress` until the batch is finalized). A
  pending journal holds read-only only the databases whose folder contains a record
  it names (every database when the journal cannot be read) and keeps its notes out
  of structural moves, renames, deletes and archives until it is resolved. A desktop
  or CLI batch rolls back each other unfinished journal of the same database it can
  after read-only preflight succeeds; activation
  rolls back the rest or moves a journal it cannot read or restore (or a non-regular
  `*.json` entry), with its backups,
  into `quarantine/`. Completed and rolled-back journals stay for operation-ID replay;
  activation removes a completed one after 30 days.
  A named record that is missing counts as a conflict, like a changed one. Undo and
  redo of a database step write the same journal as `history-undo-<ULID>` or
  `history-redo-<ULID>`; it is removed with its backups once the step is finished.
- `recovery/database_relation_schemas/` — separate durable version-1 journals
  for reciprocal Relation property creation and version-2 journals for existing
  Relation configuration/type changes, with raw manifest backups. They use
  the same retention and conflict policy as Relation value journals; self-pairs
  change a single manifest. Activation preflights both namespaces before any
  restore. Completed IDs replay the original property IDs without another write.
  A backup directory without its journal is left by a crash before publication;
  its manifests were never replaced. Activation and a retry of that operation ID
  move it into `quarantine/` instead of deleting it. Relation value journals in
  `recovery/database_relations/` handle such a directory the same way.
  A journal that cannot be read or restored does not stop the vault from
  opening: the databases it names (every database if unreadable) stay read-only
  until a later activation recovers it, and the journal and backups are kept.
  The archive panel lists such journals and everything in the `quarantine/` folders
  (here, in `property-ops/` and in `recovery/creative/`) and can run the recovery again;
  it never deletes them.
  Configuration changes may affect up to three manifests and preserve the old
  inverse property when disconnecting a pair. Version-1 remains readable.
- `sync/` — the state of encrypted synchronisation **of this device** (see
  the sync plan, Р10): `state.db` (SQLite with a schema number in `PRAGMA user_version`),
  `lock` (held by one pass of the engine) and `session.lock` (held while the sync of this vault runs, so
  that two programs never synchronise one vault). `state.db` is not a cache and not the only copy of
  the data: when it is lost or damaged (a damaged file is moved aside as `state.db.broken-<time>`), the
  device reconciles every file again by content hash, links what is equal, makes conflict copies of
  what differs and deletes nothing. A `state.db` written by a newer Amby (a newer schema number) is
  left untouched. It also keeps the identity of the device and of the space: a vault copied to another
  computer is noticed by that and starts from a full reconcile instead of posing as the old device.
  It is never synchronised. `sync/bases/` holds the **base** of each synchronised Markdown note: the
  bytes of the last version the device knew to be equal on disk and on the server, kept under the
  content hash (`<item id>/<hash>`), so that edits of two computers in different places of a note can be
  merged (sync plan, appendix Г, Г6–Г9). A base is rebuildable in the sense that losing it only turns the
  next merge into a conflict; it is checked against its hash before it is used, and it never leaves the
  device.
- `conflicts/<id>/` — the **second version of a conflicted file**, kept by synchronisation instead of a
  copy beside the file (sync plan, appendix Г, Г20–Г30). `<id>` is twelve lowercase hex characters.
  A set holds `other<ext>` (the bytes of the version that did not keep the name, byte for byte, with the
  extension of the original), `base<ext>` (the common base, only for a text conflict that had one) and
  `meta.json` (compact UTF-8 JSON, written last: `v`, `id`, `kind`, `item_id`, `path`, `other`,
  `other_hash`, `other_size`, `base`, `base_hash`; no time and nothing that depends on the device, so two
  devices that make the same set write the same bytes). A set exists only when `meta.json` and an `other`
  file with the hash from `meta.json` are both there. The files are ordinary synchronised files: the
  conflict is listed and resolved from any device, and resolving it moves the set to the vault trash
  (`.amby/trash/`). Conflict marks (`<<<<<<<` and the like) are never written into a note. Conflict copies
  made before this layout (`Name.<id>-conflict.md` beside the file) stay where they are and are still
  listed as conflicts. The indexer does not read this folder.
- `migrations/database-layout-v2/<ULID>/` — the log and immutable source copies of the explicit upgrade of databases to a single JSON and a shared `assets/` folder. They are kept after completion, are not a cache, and are not synchronised.
- `migrations/preset-own-v1/` — the automatic one-time migration of a vault from a built-in preset (`minimal`, `simple`, `standard`) to its own editable preset (`My preset`), preserving enabled modules, dock layout and unknown keys in `.amby/workspace.json` (`presetMigrationVersion: 1`). `backup.json` holds the exact pre-migration `workspace.json` bytes (written before any mutation; never overwritten on retry) and `outcome.json` records versioned progress (`in_progress`, `completed`, `rolled_back`, `failed`). Both stay on this device and are not synchronised; explicit rollback (`rollbackPresetMigration`) restores `backup.json` verbatim.
- future versioned, documented metadata files.

### Editing a workspace's module switches

In a workspace migrated to its own preset, the CLI updates canonical IDs in
`enabledModules` and `layout.activeModules`, and short built-in IDs in
`customPresets[].activeModules` for the preset named by `layout.activePresetId`.
It preserves the active preset ID, migration version, profile and its snapshot,
dock layout, other presets and unknown fields. It compares the original
workspace bytes immediately before atomically replacing the file. The
desktop reloads external changes without publishing its old switches.

New profile snapshots are unsigned. Readers ignore legacy `profile.snapshot.signature`
values. When the desktop replaces a snapshot, it drops the legacy signature and
preserves unknown snapshot fields. Reads and other workspace writes retain the
stored snapshot.

### Which files of `.amby/` are synchronised

Every file or folder in `.amby/` states here whether it travels to the other devices. **A new file
that does not say so is not synchronised** (sync plan, Р4): an unknown file neither leaves the
computer nor gets lost. The engine enforces the same list (`sync/core/src/engine/rules.rs`), and a
test holds the two together.

| Entry                      | Synchronised | Why                                                                    |
| -------------------------- | ------------ | ---------------------------------------------------------------------- |
| `properties.json`          | yes          | user data of the notes, for the old versions                           |
| `properties/`              | yes          | the look of note properties: groups, marks, layout                     |
| `property-ops/`            | no           | journal of unfinished edits of this device                             |
| `blocks/`                  | yes          | per-note UI sidecars                                                   |
| `graph-layout.json`        | yes          | user state                                                             |
| `icons.jsonl`              | yes          | custom icons for notes, folders and database elements                  |
| `favorites.jsonl`          | yes          | favorite items in display order                                        |
| `icon-images/`             | yes          | content-addressed image icons                                          |
| `session.json`             | no           | tabs and view state of this device                                     |
| `property-backups/`        | yes          | immutable backups of removed properties                                |
| `conflicts/`               | yes          | second versions of conflicts, listed and resolved from any device      |
| `notes.db`, `-wal`, `-shm` | no           | rebuildable index                                                      |
| `operation.lock`           | no           | exclusive local lease for desktop and CLI structural writes            |
| `text-write.lock`          | no           | advisory lock for simple local Markdown writes                         |
| `history/`                 | no           | each device keeps its own snapshots                                    |
| `ai/`                      | no           | conversations remain on this device                                    |
| `recovery/`                | no           | drafts and journals of this device                                     |
| `archive/`                 | yes          | the archive (К1): files repeat their vault paths; `.meta/` has records |
| `trash/`                   | no           | service trash of this device (closed conflicts, refused system trash)  |
| `migrations/`              | no           | journals of this device                                                |
| `sync/`                    | no           | state of synchronisation of this device                                |
| `workspace.json`, others   | no           | not named: the default is "no"                                         |

Files written by synchronisation itself follow the rules of the vault: a file that arrives from another
device replaces the local one only after a history snapshot with the reason `sync-overwrite` (taken
even when the history is switched off). A file that another program saves or creates at the instant
of the replacement stays: the write is refused and the next pass decides again. Writing a copy of a
conflict or resolving one replaces whatever is there. A file deleted on another device goes to the system
trash of this computer, or to `.amby/trash/` when the system trash refuses it or the path is inside
`.amby/` (sync plan, К3, К11 (б); never destroyed). The writes of synchronisation are not registered as
writes of the application, so the watcher reports them like changes made by another program.

The directory is application metadata, not an Obsidian configuration directory.
Amby must not change `.obsidian` settings or plugin data.

### Icons and favorites

`favorites.jsonl` has one `{"id":"<key>"}` per line. Line order is the display order.
`icons.jsonl` has one `{"id":"<key>","icon":"<value>"}` per line, sorted by key.
New rows are UTF-8 with LF endings and a final newline. Rust writes replacements atomically
and retains unknown rows and fields verbatim. It logs broken rows and keeps their bytes.

Notes use their `amby-id`. Folder keys use `folder:<vault-relative path>` with `/` separators.
Database property and view keys keep their existing prefixes and IDs. Folder moves and renames
update keys for the folder and its descendants. Archiving and deleting items leave their rows
available for a restore.

An icon value is an emoji, a named `amby-icon:` value, or an `amby-image:<hash>.<ext>`
reference. The corresponding `icon-images/<hash>.<ext>` holds the image bytes and uses
the lowercase BLAKE3 digest of those bytes. The supported extensions are `png`, `jpeg`,
`webp`, and `gif`. An image that arrives after its row is displayed when its file appears.
Unreferenced image files are retained.

The one-time local migration records `in_progress`, `failed`, or `completed` in
`migrations/icons-favorites-v1/outcome.json`. Its `backup.json` preserves the exact original
session bytes when a session exists. Retries reuse that backup. Existing sidecars keep their
icons and favorite order, with missing icons and local favorites appended by key or order as
appropriate. The migration drops and logs folder keys outside the vault, and skips and logs a legacy
image it cannot read (its bytes stay in the backup). After saving and
re-reading both sidecars, it atomically removes the two legacy fields from `session.json`,
preserving all other values, then marks completion. A failed preflight or sidecar write
leaves the session intact. To roll back for an older Amby build, close Amby and restore the
backup as `.amby/session.json`. The current build continues to use the synchronized sidecars.
[Sync merge rules](sync-format.md#7-workspace-metadata-merges) describe how concurrent changes
are reconciled.

## Frontmatter `amby-id`

Amby's service identifier is the top-level YAML field `amby-id`. It is a
canonical uppercase ULID, for example `01ARZ3NDEKTSV4RRFFQ69G5FAV`, stable across
rename and move. The generic `id` field belongs to the user, including numbers,
nulls, external strings such as `jira-123`, and collections. New assignments
never replace or remove it. An explicit `amby-id` always takes precedence;
an invalid value produces a diagnostic and never falls back to generic `id`.

The optional Amby-owned `amby-title` field is a non-empty display-title
override. Readers resolve titles as `amby-title`, then the first Markdown H1,
then the filename. It does not replace the generic `title` field and does not
require a filesystem rename.

The optional Amby-owned `amby-pages` boolean asks for the paged view of a note:
its first-level headings become tabs. It only matters when the editor setting
"Note pages" is "Only in marked notes"; `amby-pages: false` turns pages off for
that note in every mode. The view never rewrites the file: pages are a display of
ordinary headings, so other Markdown tools show a normal note. Amby writes or
removes the field only when the person uses "Pages in this note" in the note
menu, and then writes the smallest value for the current setting.

A generic `id`, whatever it holds (a canonical ULID included), belongs to the
user or to another app. Amby never reads it as identity, never copies it into
`amby-id`, and never changes or removes it: its bytes stay exact. A note with such
an `id` and no `amby-id` is treated like any note without `amby-id`: it gets a
freshly generated one by the same path (index or the ID migration, with journal,
backup and atomic writes). It is not a conflict, saves are not refused, and notes
sharing the same foreign `id` are not duplicates. Version-1 migration journals
written by older builds, which may carry a ULID taken from `id`, are still
validated, resumed and rolled back.

Both notes with a duplicate ID remain visible in the tree and searchable.
The existing primary path (or first deterministic path on a rebuild) retains
the stable index ID; other duplicates get a rebuildable path-scoped conflict
key. Invalid namespaced IDs and YAML forms that cannot accept ID insertion
also get conflict keys where their body can be parsed. No conflict key is
written into Markdown. Conflicts are re-read on refresh, including the primary
member of a duplicate group. Body saves, deleted-note restoration, and durable
custom-property mutations are refused until the identity is unique again.
The editor and properties panel show a localized read-only warning. Malformed
YAML uses the separate body-editing policy below; it is not an ID conflict.

A **conflict copy made by synchronisation before the layout of `.amby/conflicts/`** (`Name.<12 hex>-conflict.md`, next to
the file, listed in the list of conflicts of the sync screen) carries the same
`amby-id` as the file it was copied from. It is the one duplicate that never takes
the identity and never blocks the other: the file under its real name keeps the
stable ID and stays editable whatever the order of paths, and the copy is a
visible, searchable, read-only duplicate until the person resolves the conflict
(keep the file, replace it with the copy, or keep both). Nothing is written into
either file for this. Any other file with the same ID still blocks both, as above.
A copy never holds the identity, even when its file is missing: then it has only its path-scoped conflict
key. Once "keep both" gives the copy an `amby-id` of its own, it is an ordinary note.

The index's `identity_version = 3` marker invalidates the metadata skip path
once so older cached interpretations are re-read. SQLite is still disposable;
rebuilding it neither migrates IDs nor deletes durable property data.

Version 3 invalidates the disposable metadata cache only; it never migrates
Markdown or sidecars. Reverting to version 2 would trust ambiguous generic IDs
again and is not a safe identity rollback. Use the existing versioned migration
journal/backups to undo an explicit source migration, and delete only the SQLite
cache to rebuild its keys.

### Malformed frontmatter

Frontmatter status is `none`, `valid`, `invalid`, or `unterminated`. A closed
envelope with a YAML parse error or a non-mapping root (including a scalar,
sequence, or explicit null) still exposes the Markdown body. The index keeps its
path, filename/title fallback, body-derived title, tags, wiki links, word count,
and search text. YAML-derived properties/tags are unavailable, and the properties
panel displays a localized diagnostic rather than hiding the note.

Invalid YAML cannot establish a trusted stable ID. The index uses disposable
`amby-opaque:body:<relative-path>` keys, re-read on every scan, without inserting
or changing an ID in the source. These keys never identify durable custom
properties. Body saves validate the key against the current path and envelope,
preserve the complete YAML envelope byte-for-byte (including BOM and mixed line
endings), and apply the existing line-ending convention only to the body. Saves
snapshot the original bytes before an atomic publication. Opaque-note revisions
hash the full source, so even a YAML-only external change conflicts with an older
save. Property mutations are blocked in the backend as well as the UI.

An opening `---` line with no closing fence is `unterminated`: there is no safe
boundary between YAML and Markdown. Amby indexes the complete source to keep it
discoverable, uses `amby-opaque:source:<relative-path>`, and forces the editor to
Source mode. The user can explicitly edit that full source, with normal BOM and
dominant line-ending preservation; Amby never inserts a delimiter or repairs YAML
automatically. Once repaired, save, refresh the vault, and reopen the note. A
stale opaque key cannot save after its source becomes valid or its boundary
changes. Refresh replaces it with the recovered/new stable identity.

Opaque keys are path-scoped, not stable across moves or cache rebuilds after
repair. Move indexing derives a key for the new path without rewriting YAML.
Deleted-note restoration validates the path against the retained source template
and uses the no-replace writer. Link refactors preserve invalid closed envelopes
and replace references only in the body; unterminated sources are excluded from
automatic link replacement because their YAML boundary is unknown. Invalid YAML
is never a reason to discard the source, apply a frontmatter migration, or hide
its text from the tree/search.

Recoverable YAML warnings acknowledge completed watcher events. A note that
cannot be read (not UTF-8, no access) is never treated as deleted: the scan
reports it in a warning, leaves it out and keeps its indexed row, if it had one.
One such note does not stop the vault from loading or other notes from being
read; the ID preflight lists it in `unreadableNotes` and never writes it. Once
the file can be read again, its next watcher event or a rescan indexes it.

The same holds for a folder that cannot be entered. The vault opens without it, a notice names the
folder, and the notes the index knows in it keep their rows, their identity and history, and their
place in the tree. A copy elsewhere with the same `amby-id` is a conflict, not a move. Databases can be
read: those inside the folder keep what they had published, read-only. Sync, workshops and every change
of a database that looks through the vault stay strict: they stop instead of working from a part of it.

### Lossless ID insertion

When an ID is assigned, Amby inserts one line immediately after the opening
frontmatter fence without serializing the existing YAML. The original BOM,
comments, quotes, anchors, whitespace, fence bytes, and body remain unchanged,
including mixed line endings. The inserted line uses the opening fence's line
ending. If there is no envelope, Amby creates one using the body's first line
ending (LF for an empty or single-line body), keeping any BOM at byte zero.

Empty and comment-only envelopes accept their first property. Every existing
`amby-id` value, including null, numbers, and collections, is protected from
replacement. Generic `id` values are preserved as ordinary YAML properties. Malformed or unterminated frontmatter, scalar/sequence roots, and
representations that cannot accept the splice safely (such as root flow maps)
return an error identifying the file; Amby does not reformat them to make the
insertion succeed. It validates the resulting YAML against the original
mapping plus the new ID before writing any bytes.

ID assignment uses the atomic raw-byte writer, with the existing history
snapshot or migration backup. During indexing, missing IDs share the existing history
batch journal. Each group publishes its snapshots before the first note write, subject to
the vault's history setting. The indexer checks source bytes again before each write.
If it stops partway, already assigned IDs remain, and a later scan can resume with the
remaining notes. A published version can exist for a note that was never rewritten.
The body editor's dominant-line-ending conversion
does not run for this metadata-only operation.

### Lossless YAML property bindings

Database property bindings update only an exact, case-sensitive top-level YAML
key. The splice scanner accepts mapping entries at column zero and leaves
nested mappings, block scalar contents, comments, anchors, quotes, key order,
the BOM, and the existing line-ending style untouched. The result is parsed
again and its mapping is compared with the expected mapping before the caller
may publish any bytes.

Single-line flow collections are supported when their delimiters are balanced
and they contain no anchors, aliases or tags outside quoted text. This includes
the inline lists generated for relation properties. Root flow mappings, anchors,
aliases, block scalars, multiline values and duplicate keys are not guessed or
reserialized: the operation returns a safe error without producing a replacement. Malformed YAML, non-mapping roots, and
ambiguous key syntax follow the same rule. New property values may use the
lossless inline scalar/collection representation emitted by the property
serializer. A new text with line breaks is written on one line, as a double-quoted
scalar with `\n` escapes. Removing a property with a multiline or complex value is refused
because deleting only its header could attach its continuation lines to a
different key.

### ID migration recovery

An ID migration creates its versioned journal in `.amby/migrations/` before it
creates a backup or changes a note. The journal contains the complete planned
file list, a generated or retained legacy ID for each file, a vault-relative backup root, and
durable per-file progress (`pending`, `backupCreated`, `applied`, or
`rolledBack`). Journal writes are atomic and sync both the journal and its
parent directory.

Notes are processed in groups of 64. For a group Amby first publishes the
no-replace raw-byte backups and records them in one journal write, then writes the IDs
atomically and records the notes as applied in a second one. Each backup and each note
is durable by itself, and no note is written before the backup of its whole group
is recorded. After a stop the files can therefore only be ahead of the journal, by at most one
group. A failure on one note stops the migration after its group; the notes that were written are
recorded. A journal is marked `completed` only after every file is applied.
On the next vault-open attempt an incomplete (`planned` or `inProgress`)
journal is surfaced before indexing; the user may resume it, roll it back, or
inspect it without opening the vault. Resume recognises a note that already
matches the exact planned output when a crash occurred between the note write
and the journal update. Rollback restores raw backup bytes only when the
current bytes equal the original or the exact migration result; an unchanged
ID alone is insufficient. Edits made after a stop are never overwritten. Resume counts an
edited note that already carries its planned ID as applied and stops at an edited note without
one. Rollback of an unfinished migration leaves edited notes as they are, so that the vault can
be opened again. A note deleted after the stop stays deleted and stops neither. Both resume and
rollback are idempotent.

A note that a journal cannot name safely (a symbolic link, or a name with `:`) is not planned and
stays without an `amby-id`. A `planned` journal with no file started and with paths that do not
pass validation touched nothing and is not surfaced.

New journals use version 2. Version-1 journals remain recoverable: the old
serialized and lossless generic-ID outputs are reconstructed only for
read-only comparison with the backup. Already-applied v1 notes remain as-is
on resume; pending writes use `amby-id`. No new write uses generic `id`.
Rollback of a completed migration uses the same journal and restores its raw
backups, provided subsequent edits have not changed the files; otherwise it is refused before the
first write. Do not delete
backups or journals until recovery is no longer needed, and do not downgrade
to an older Amby build against newly created namespaced-only notes: older
builds do not understand this identity format.

## Compatibility invariant

No Amby operation may make a note, attachment, Canvas, or Excalidraw file
unusable in Obsidian. Unknown content must be preserved until M2's lossless
document model is complete.

## Saving text files

Text writes use a sibling temporary file, flush it to disk, and then atomically
rename it over the target. A failed write removes its temporary file and never
truncates the original note. Existing UTF-8 BOM and the dominant line-ending
style (LF or CRLF) are preserved. Amby refuses to rewrite a non-UTF-8 text file
through the text editor rather than silently changing its encoding.

Creation uses a separate no-replace publication path: a file or attachment
cannot replace a path that appeared after Amby checked whether a name was free.
macOS and Windows rename a fully synced sibling temporary file exclusively, which fails when
the name is taken. Linux links it, and so does macOS where the exclusive rename is unavailable. On
filesystems that do not support hard links (including common FAT/exFAT and some
network configurations), Amby first makes a complete, synced staging sibling durable, writes and
locks a sibling `<staging>.pub` publication record (target name, staging name, byte length, and
SHA-256) atomically before reserving the final path with `create_new`, streams the staged bytes into
that reservation and syncs it, and removes staging, record, or a failed reservation only when safe.
Before indexing or sync, reconciliation handles any unlocked `.pub` record immediately (without the
24-hour staging wait): if the target matches the complete recorded digest it removes the duplicate
staging and record; otherwise it leaves the target untouched (never overwriting a file based on
name, length, or prefix) and moves the intact staging copy into `.amby/recovery/staging/` for an
explicit decision. No path uses an overwriting rename. Attachment imports enforce product limits (100MB disk files, 25MB
clipboard payloads), sanitize stems and extensions (ASCII alphanumeric only,
preventing directory traversal), and classify SVGs as non-inline file attachments.

Matching versions of Amby coordinate CLI edits, desktop text saves, history restores,
and incoming Markdown replacements with the local `.amby/text-write.lock` advisory
lock. History operations share `.amby/history/.lock` across processes. These empty
coordination files stay in place so processes lock the same filesystem entry. A CLI
edit, like a property, link or database edit of the desktop, compares the source bytes again
immediately before publication.
External editors and older Amby versions can still write without this lock.
On macOS, where the filesystem supports atomic exchange, checked replacements
of existing regular files exchange the staged and live entries and verify the
displaced bytes. If another save landed after comparison, Amby attempts to
exchange back and reports a conflict. For a visible Markdown note with a known
vault, the external bytes are also recorded as an `external-save` history version
even with history disabled. Automatic pruning skips these versions because each
may be the only copy of a concurrent save. If rollback or preservation fails,
unverified entries stay at the staging path for recovery. Recovery skips stale
files while a vault writer holds the text lock. On macOS filesystems without
atomic exchange (exFAT and FAT32/`msdos`), checked replacements of existing
regular files never move the live file away: Amby skips the exchange call,
holds an open descriptor (`O_NOFOLLOW | O_NONBLOCK`) on the live file across
a plain rename-over, reads the held descriptor immediately afterwards, and
rereads it once more before closing to catch slightly later in-place writes.
If the displaced bytes differ from what was expected, Amby writes them
durably to a sibling staging file first, waits up to half a second for a program that is
still writing, records them as `external-save` in
history when the file is visible Markdown of a known vault, and puts them back
only while the path still holds Amby's staged inode and bytes. If a second outside
save is already there, it stays, and the displaced text is in history. When history or putting
back fails, the staging copy stays on disk for recovery. Two honest limits remain on exFAT and FAT32 because the kernel
provides no atomic exchange: an outside rename that overlaps Amby's own
`open` and `rename` is not captured by the held descriptor, so that save is lost without
a notice (the window is as long as the outside rename itself, 1 to 2 ms in tests of
2026-12-28; these volumes also refuse `RENAME_EXCL`, so moving the old file aside first
would not close it safely), and a
process stop or disk unplug between `rename` and syncing the displaced bytes
to the staging sibling can lose them. Other volumes without exchange, such as network
folders, keep the comparison followed by a plain rename.
On macOS exFAT and FAT volumes, restoring a version over an existing file with other
text never replaces it: the version is written beside it as `Name (recovered).ext`, a
Markdown copy with an `amby-id` gets a new one, and an AI edit there cannot be undone
in place.
Restoring a version therefore reads the file under the lock, keeps those bytes as a
`restore` version and replaces the file only while it still holds them; a deleted note
is published only if no file has appeared in its place. A failed comparison refuses
the restore as a revision conflict. The database layout upgrade writes
the manifest under the same lock and only over the bytes it planned from.

Autosave work is serialized per file. A completed older write cannot clear the
unsaved state of a newer in-memory buffer, and a stale queued buffer is skipped.

Desktop activation and structural CLI writes acquire the same local advisory
lock, `.amby/operation.lock`. If the active desktop owns the lease, it handles
the CLI request under its mutation gate. Structural publication uses
`.amby/text-write.lock` to coordinate with the CLI, desktop saves and sync
publication. A pending structural journal also defers sync passes and text
saves for that vault. Amby records planned moves and rewrites in
`.amby/recovery/cli/structural.json` with a version. A small sidecar tracks the current step. Recovery
recognizes a published step by its expected bytes or its new place with verified identity (optional
`Move.identity` recorded on new journals; older journals fall back to a matching rewrite step's
`before` header or exact `digest`) and verifies completed moves before replaying dependent rewrites
or history updates, including after cursor advancement. A rewrite step also names its rule (`rule`:
old and new link texts, the title, the database name; optional, versions 1 and 2 without it stay
valid). A note saved by another program since the plan gets the same change in the text it holds
now only when its identity matches unambiguously (and title updates require a matching `amby-id`),
and a note deleted meanwhile is skipped for link-only rewrites. If a replacement has a different ID,
missing or ambiguous identity (such as a duplicate `amby-id` in the vault), recovery stops with a
conflict and leaves the journal and files untouched. If the first move cannot run and the item is
still only in its old place, nothing has happened: Amby drops the journal and refuses the
operation. In other cases where the contents match no recorded state, such as a journal
without a rule, recovery keeps the journal and the current files for inspection.

## External changes

The rebuildable SQLite index stores `mtime_ns` as Unix nanoseconds at the
filesystem's available precision. The existing `mtime`/IPC `modified` values
remain Unix seconds for display. Unknown or unrepresentable precise timestamps
are stored as NULL and never qualify for a metadata cache hit. A cold scan can
skip a note only when its precise timestamp and size match; this assumes those
metadata changed when the contents changed while Amby was not watching.

Watcher events invalidate the affected paths before notifying any renderer,
even when the precise timestamp and size are identical. Folder events include
descendants; OS rescan flags, missing event paths, and watcher errors request a
full content scan. Access-only events are ignored. Exact self-write fingerprints
still suppress Amby's own events, but do not suppress external text with equal
size/time. Content is re-read directly for invalidated files; no additional
persistent hash algorithm or cryptographic hash is needed for this decision.
Events arriving during a refresh remain queued, and failed refreshes retain
their invalidations for retry. Queues belong to one vault activation. Renderers
also re-read open descendants on folder/root events, applying the usual dirty
buffer conflict rules.

Cache stamp format version 2 is recorded as `index_metadata.file_stamp_version`.
Initialization inspects the schema before adding the nullable `mtime_ns` column;
the column and outcome marker commit in one SQLite transaction. Existing rows
start with NULL and are re-read once. A failed upgrade rolls back to the prior
cache schema/rows; retry is safe. Markdown, IDs, and durable property sidecars are
not migrated. For rollback/recovery, close Amby and remove only the rebuildable
`.amby/notes.db` database and its `-wal`/`-shm` companions, then reopen to rebuild
from Markdown and durable sidecars. Do not remove the `.amby/` directory.

Changes from outside Amby are coalesced during short filesystem bursts and then
re-indexed. Clean open documents reload automatically. If an open document has
unsaved edits, autosave is paused and Amby presents both versions: the user can
accept the external text, explicitly save the local text, or create a manual
merge buffer. A uniquely named sibling copy (`Name.<random-id>-conflict.md`)
can preserve the local text before
accepting an external version. An externally deleted open document is never closed silently; its
local version can be restored by an explicit save.

Renderer reconciliation waits for already-running autosaves without flushing
queued edits. It compares disk revisions with the saved baseline rather than
newer dirty editor text, and ignores a read of the baseline captured before a
local save completed. A genuinely different revision still pauses autosave.
The conflict dialog may be dismissed without resolving the conflict: local
edits and recovery drafts remain, autosave stays paused, and the note's warning
banner can reopen the comparison. Further events update a dismissed conflict
without reopening it automatically.

Deletion is classified after the coalesced tree refresh by the stable note ID,
not only by the platform-specific raw watcher event (`remove` versus `rename`).
While a Markdown buffer is open, Amby retains its last complete source as an
in-memory restore template. Explicit restoration validates the active vault and
stable ID, publishes with the atomic no-replace path, preserves opaque
frontmatter, UTF-8 BOM, and the dominant line-ending convention, then rebuilds
the SQLite cache entry. If the path reappears before publication, restoration
fails instead of overwriting the new file.

## Local history

Before Amby replaces an existing note or text file, it stores the original raw
bytes in `.amby/history/`. Snapshots preserve BOM and line endings exactly and
include the original byte count plus an integrity hash; a damaged version is
never restored silently. A versioned `.amby/history/manifest.json` is the
authoritative snapshot metadata index, so opening one note's history does not
scan every metadata JSON file. Older per-snapshot JSON metadata is imported once
when the manifest is first needed; it may remain on disk as harmless legacy
metadata.

Normal `note-save` and `file-save` autosaves create at most one pre-write
history snapshot per source file in a rolling ten-minute interval. This
coalesces versions only: the Markdown/text file is still saved after the normal
short editor debounce, recovery drafts remain durable, and no existing history
entry is deleted. ID assignment, link refactor, restore, and other explicitly
forced snapshots keep their recovery points regardless of the autosave interval;
rename and move retain their existing rollback/recovery contracts. A link refactor
that rewrites many notes stores all their versions first, under one
`.amby/history/snapshot-batch-journal.json` and one manifest write, before the
first note is overwritten; after a crash, data files the manifest does not name
are removed (their notes were not yet rewritten) and the journal is cleared. Versions are
kept by the note's vault-relative path, and a rename or move made in Amby carries
them to the new path (one atomic manifest write), so a renamed note keeps its
history and a new note at the old path starts with none. A failure to move them
is logged and leaves them at the old path; the files are not affected. Archive
keeps them at the original path, where the note returns on restore.

A rename that Amby did not make (arrived through sync, or done in Finder or
another app) is recognised by the index when it next reads the vault: a note
under a new path whose `amby-id` the index held for an old path that no longer
exists. The versions of the old path move to the new one in the same atomic
manifest write, before the index commit; an interrupted or failed move leaves
them at the old path, never lost. Nothing moves when identity is ambiguous: the
id is claimed by more than one file, the note is keyed by its path (broken or
unusable header), the old path still exists (a copy, a swap of names), the new
path already has versions of its own, or two moves meet. A note the index never
saw with an `amby-id` (renamed before its first indexing) keeps its versions at
the old path. The same rules apply to the point update for changed paths and to the
full scan; the point update sees only the files under the changed paths, so a
second, not yet indexed claimant of the id elsewhere is seen by the next full
scan only.

Live Preview keeps the source text of a block until the block is edited (see
`markdown-compatibility.md`). The save that may write a block in the editor's
own form for the first time since the note was loaded replaces the last file
holding the author's spelling, so it carries `rewritesSource` and its pre-write
snapshot has the reason `note-rewrite`: it is never coalesced with autosaves, and
it is the one snapshot taken even when history is switched off for the vault
(history disabled otherwise creates nothing). The editor asks for it once per
loaded text; the request stays pending until a write that started after it has
succeeded, and a restored recovery draft asks for it as well. The browser
development adapter has no history and takes no such snapshot.

A rename or a move that rewrites links in other notes keeps every rewritten
note as a `link-refactor` snapshot first, a page title that follows the new name
or a database folder description the rename changes as a `rename` snapshot, and a
merge keeps the target's text as a `merge` snapshot. Like `note-rewrite`, these are
taken even when history is switched off: the exact undo of the operation writes
these bytes back (docs/notices.md, section 9). The undo record the interface keeps
holds only paths, snapshot ids and SHA-256 digests; nothing new is written to the
vault for it. A merged note goes to `.amby/archive/`, from where the undo brings it
back to its exact path.

History is append-only unless the person turns on automatic cleanup in the
History settings (keep N copies and/or N days per note). Automatic cleanup never
removes the newest `note-rewrite`, `sync-overwrite`, `restore`, `link-refactor`,
`rename` or `merge` snapshot of a note, does not count them against the limit, and logs a failed removal instead of
failing the save. The History panel
shows per-note and vault-wide version counts and storage use. Its explicit
cleanup action ("clear all") previews the number of versions and bytes to
remove, requires confirmation, and then removes every snapshot of the vault (or
of the one note it was started from): it keeps none, not even the newest
`note-rewrite`, `sync-overwrite` or `restore` one that automatic cleanup
protects.
Automatic cleanup stages the IDs and metadata of all versions due for removal in
`.amby/history/snapshot-batch-journal.json` after the new versions are published.
Unavailable data files keep their manifest entries and are skipped for that pass.
Available data stays in place until one atomic manifest update removes the entries.
Recovery keeps every journaled version still listed in the manifest and finishes
deleting only unlisted data. The journal format is unchanged.

Explicit cleanup moves a snapshot into a staged location, atomically updates the
manifest, and only then deletes the staged data. A versioned cleanup journal
restores or completes an interrupted operation before history is used again.
This history is application metadata; the Markdown vault remains the source of
truth.

The explicit Delete action follows the application setting `files.deleteMode`
(`delete_item` takes the mode explicitly). The default `system` moves a note,
folder, or complete bundle to the operating system's trash; restoration uses
that system's trash interface. While history is on, a single note, sketch or canvas
file deleted this way first leaves a `delete` history version, from which the
workspace Ctrl+Z writes it back to its old path. It is an ordinary version: the
History settings and cleanup apply to it. Folders, bundles, other files and
deletions with history off keep no vault-local copy. `archive` does what
Archive does (the old value `vault` is read as `archive`). `permanent` removes it with no copy and
is always confirmed in the UI. A failed system or archive move is reported rather
than falling back to permanent deletion.

Archive (sync plan, appendix К) moves items to `.amby/archive/<path in the vault>` by renaming:
the path inside repeats the path of the vault, or gets a free name (`Name 2`) when that place in
the archive is taken. "Restore" puts the item back at its path in the vault, to a free name
(`Name 2.md`) when that place is taken. Restore requires the workspace shown when the archive
entry was selected to still be active. The archive is synchronised like ordinary files. Each file
has a record `.amby/archive/.meta/<id>.json` `{path, archivedAtMs}` (unknown fields are kept; no
record means the time of the file). `path` is the path inside the archive. When it differs from the
path the item had in the vault, the record also has `originalPath`; without it (including older
records) the vault path is `path`. An `originalPath` that is not a plain relative path outside
service folders, of the same depth as `path`, is ignored. A whole archived folder returns to its
original name only if the records of its files agree on one. Older versions keep the field and
ignore it. The list shows files only: restoring the last listed file of
an archived folder also puts its empty subfolders back, and deleting it removes them. A folder
with a file the list does not show stays. After a successful delete/archive, queued saves for affected
open documents are discarded so they cannot recreate the removed files. Unsaved editor text is
retained in recovery drafts when the chosen resolution requires it.

The old `.amby/trash/` is moved into the archive once per vault, when the vault is opened and
before a synchronisation session: `.amby/migrations/trash-to-archive-v1/` holds `plan.json`
(the journal: the plan, written before the first rename), `steps/` (one file per finished entry), `manifests/`
(the old descriptions of the moved entries), `completed.json` (marker and outcome) and, after a
rollback, `rolled-back-<ms>/`. Entries whose path is inside `.amby/`, without content or with a
damaged description stay in `.amby/trash/` with a reason code. Nothing is deleted; a rollback by the
journal is the developer command `rollback_archive_migration`.

Archive preview reads the selected archived file by its archive path. It never
restores, indexes, or rewrites content. Manifest, payload and child paths reject symlinks and
traversal; text is capped at 256 KiB and directory listings at 500 entries, with truncation
reported to the UI. Unsupported or binary files remain restorable without being decoded.

## Recovery journal

In-flight editor and canvas edits that have not reached the filesystem are
persisted in `.amby/recovery/`. Each recovery entry is a versioned JSON document
storing the vault generation, document kind, stable note ID or canvas path,
current path hint, timestamp, content text, and a non-cryptographic content hash.

A document can have several drafts, one from each window that left text. The current one is
`<id>.json`. A window replaces and removes only the draft it wrote itself or that the person restored
in it, named by its content hash; a draft of another window found in the way is first renamed to
`<id>~<content hash>.json`. Such a draft is removed only by the person's decision, or by the limits
below. A note that is already open offers the draft of a window that has just closed, after its own
text is saved; a draft nobody was told about is offered when the note is opened next.

Writes use atomic no-truncate publication. Draft entries are subject to per-entry
size limits (5 MB), vault-wide storage caps (50 MB), entry count limits (100
entries), and a 14-day TTL. On startup and vault activation, expired
entries are swept, an entry that cannot be read is renamed to `<name>.json.unreadable-<N>` and
kept, and quota limits are enforced by pruning the
oldest drafts. When opening a document with an unpersisted draft differing from
the on-disk version, Amby prompts the user to restore the recovered text. Tabs
restored from the previous session use the same recovery-aware load path as an
explicitly opened note, and native recovery prompts are serialized. Accepting a
draft marks the buffer dirty and immediately queues a versioned filesystem save;
the draft remains until that save succeeds. Declining loads the disk version and
deletes only that document's draft. A vault-generation change while a prompt is
open abandons the stale decision without changing either the new vault or the
old draft.

The renderer coalesces recovery snapshots per document: the first snapshot of a
dirty period starts immediately, later snapshots wait 500 ms after the latest
edit, and a 1,000 ms maximum wait prevents continuous typing from postponing the
next durable checkpoint forever. There is at most one write in flight and one
latest pending snapshot per document. Close, visibility, vault-switch, restore,
rename, and move boundaries flush the queue before releasing the document owner;
an explicit durable save still waits for its write to finish. A process crash can
therefore lose only the stated pending window plus an in-flight write. When a
filesystem save and its recovery write both fail (for example on a full disk), the
window does not close and the vault does not switch unless the person explicitly
chooses to lose the text. A recovery write error is never treated as a successful filesystem
save. A failed draft write is logged (`recovery.write_failed`) and shown once as a `warning` card of the
note, which goes away with the next successful write; a draft that cannot be read is logged
(`recovery.read_failed`) and shown as a `warning` card too, never taken for a missing draft.

## Backup and Git policy

Local history protects against accidental application actions and failed saves;
it is not a substitute for a second physical copy. A protected vault should be
backed up by the operating system or a sync service with version history.

Before enabling sync, Amby creates a full copy in its own app data, never in or
beside the vault: `<app data>/backups/<vault key>/<ULID>/`. The vault key is the
first 16 bytes (hex) of the SHA-256 of the canonical vault path, so a vault at
another path (a copy, or a folder synced between computers by Dropbox or Google
Drive) never uses another machine's receipt and gets its own copy. The native UI
harness uses its isolated app-data root. `vault/` contains all files and empty
directories, including unknown metadata and durable `.amby/` data. Known
`.amby/notes.db` and `.amby/sync/state.db` use consistent SQLite online snapshots
(`VACUUM INTO`, `quick_check`); their WAL/SHM files are not copied separately.
Symlinks, special entries, unsupported names, unreadable files and changes detected
while copying block completion instead of being silently skipped. A copy that fails
for lack of disk space reports `backup_failed`; sync does not start.

A directory with `INCOMPLETE`, or without a valid version-1 `manifest.json`, is
not a completed backup. File hashes and the source inventory are checked before
publishing the immutable manifest; only then is the receipt written.

**Receipt.** The receipt lives in app data, next to the copies:
`<app data>/backups/<vault key>/receipt.json` (version 1: canonical source path,
absolute backup root, SHA-256 of the manifest, `first_sync_ms`, `removed_ms`,
`superseded`; no credentials). It is app-data, not vault, state on purpose: an
absolute path from another computer must never travel with a vault folder. It
names only a copy directly inside its own `<vault key>/` folder; anything else is
refused. It is replaced atomically.

**One copy per vault.** A second enable reuses the recorded copy after
re-verifying it. A copy that is missing, incomplete or damaged is never repaired or
overwritten and is not a dead end: enabling makes a new copy in a new ULID folder
and the receipt is replaced atomically so that it names the new one. A damaged copy
stays on disk, listed in `superseded`, and can be deleted from Settings. An
unreadable receipt is renamed aside (`receipt.unreadable-<ULID>.json`), not
deleted. The status carries `backupMissing` while a recorded copy is gone, so
Settings explains that a new one is made the next time sync is switched on.
Automatic resumption validates the receipt and manifest without rehashing every
file and never makes a copy for a vault that has a record (only for a vault with
none); this is a snapshot of files on disk, not an ongoing backup.

**Retention.** The copy is deleted 14 days after the first successful sync of the
vault: the first completed (`Done`) pass of a session whose receipt has no
`first_sync_ms` records it; the next vault activation (app start or opening the
vault) at or after that time removes the copy and writes `removed_ms`. The record
is kept, so a synced vault whose copy expired (or was deleted in Settings) is not
copied again when sync is switched off and on or the app restarts; a copy deleted
_before_ the first sync is made again when sync is switched on. Deletion goes
through a single function that accepts only a ULID folder directly inside the
vault's own backups folder (no symlinks, canonical path), never the vault, and is
the only code that removes a copy besides discarding an unpublished partial copy.

**Legacy copies.** Versions before this one wrote `<vault-name>.amby-backups/<ULID>/`
beside the vault and a receipt `.amby/sync/pre-sync-backup.json` inside it. That
receipt is still read (an app-data receipt wins when both exist) and its copy stays
valid as long as it exists, but it is never written, deleted or moved and the copy
is never removed automatically; the file is still omitted from new copies. If the
sibling folder was deleted, the stale receipt is ignored and a new copy is made in
app data. Settings offers "Show" and "Delete old copy" only for the legacy copy
that the in-vault receipt names; other `*.amby-backups` folders are only listed
(restorable) and never touched.

Settings → General → Backups lists the open vault's completed, incomplete,
missing and damaged copies ("Copy before sync: created <date>", with Show, which
reveals the folder in the file manager, and Delete behind the in-app confirmation
dialog, plus the date of the automatic deletion). Metadata alone is never labeled verified: explicit
verification hashes every copied file against the version-1 manifest and, for
the recorded pre-sync copy, verifies the receipt's manifest digest. The same
manager is available from the sync vault's backup disclosure. It does not read
credentials and works without a sync account. Existing `RESTORE.txt` files remain
unchanged as an emergency manual procedure.

Restoring asks for a parent folder through the native picker. Backup IDs are
resolved by Rust under the active vault's backup family (or its recorded receipt),
not from renderer-supplied filesystem paths. Catalogs carry the backend vault
generation; stale verification/restore requests are refused, including a vault
switch while the folder picker is open. The destination must be outside the
active vault and backup directory.

Each restore exclusively reserves `<vault-name>-restored-<operation-id>/` with
an `INCOMPLETE` marker and a version-1 `operation.json` journal. Its `vault/`
subfolder receives the files byte for byte. Only `.amby/sync` is mapped to a new,
unused `.amby/sync-before-restore-<ULID>` path **in the new copy**, preserving the
old durable state and preventing automatic sync. No note IDs, unknown sidecars,
BOMs or line endings are rewritten. The backup is verified before copying and
again after it; the output is checked against the manifest with this sole path
mapping. Directory and file durability precede the completed journal and removal
of `INCOMPLETE`. A completed operation replays only if the output is unchanged;
it never overwrites later edits. On failure the partial folder and journal remain,
and a retry can create a new operation. The UI reports success only after the
completion boundary and offers an explicit "Open in Amby" action using the normal
save/close/profile-selection path. The source vault and immutable backup remain
unchanged and can keep working while a separate copy is restored.

Rollback is to keep using the original vault; no original data was replaced.
After verifying the restored notes, the owner may remove an unwanted partial
restore folder through the operating system. Amby does not silently delete it.
Automatic schedules, retention pruning and discovery of moved external backups
are outside this first recovery UI; the backup still does not protect against
failure of its physical disk.

Git is a useful optional third layer for Markdown-first vaults: initialise it
only with the user's explicit choice, commit the user-visible note and asset
files, and keep `.amby/` ignored because it contains rebuildable indexes and
local recovery data. Amby must not silently initialise repositories, create
commits, rewrite history, or push to a remote: each can conflict with a user's
existing workflow and is itself a data-changing operation.

## Plugin settings

`moduleSettings` in `.amby/workspace.json` also holds one object per plugin, under the plugin's ID,
written by `api.settings` (scope `vault`, up to 256 KB). Amby does not read what is inside and keeps
it when the plugin is off or removed. Each writer changes only its own key.

## Templates and daily notes

Two workspace modules: Templates is on in the Standard set, Daily notes is opt-in. Their settings live in
`.amby/workspace.json` under `moduleSettings`: `templates.folder` (default
`Templates`) and `daily.folder` (default `Daily`, `.` for the vault root) and
`daily.template` (a template name, none by default). A folder must be vault-relative,
without `..`, hidden or service folders; an unacceptable value means the default. A
module list saved before the catalogue revision `2026-11-20` gets Templates once (Daily
notes only when the list names it); after the next save of the list a switched-off module
stays off. The rule is shared by
the app (`readWorkspaceModuleConfig`) and the CLI (`vault_tools::modules`).

A template is any Markdown note in the templates folder. A note made from it is a new
note made through the regular creation path: the template's own `amby-id` is dropped
and a fresh one assigned, `{{title}}` (the new name), `{{date}}` (`YYYY-MM-DD`) and
`{{time}}` (`HH:MM`, local time) are replaced everywhere, header included, and every
other byte, other apps' metadata included, is copied as written. The template is never
written. Placeholder tokens inside a supplied title stay literal. When adding a page,
Amby extracts the body before substitution and refuses malformed or unterminated
frontmatter. A new template made from the app goes into the templates folder (made when
missing), starts with `# {{title}}` and `{{date}}`, and never replaces an existing note. The note for a day is `<daily folder>/YYYY-MM-DD.md`, made once from the daily
template when it is missing (its `{{title}}` is the date); an existing note is only
opened. The rules live in `crates/amby-core/src/note_templates.rs`.

A template can also fill a new page of an open note (see `amby-pages` above). The page is
always added after the last one and existing text is not rewritten, also when a page of that name
exists. The template's frontmatter is left out, and a first heading equal to the page's name is
dropped because the page has it. Headings that would start further pages are lowered below the
page's heading, so one template is one page; every other block is kept as written. A template that
the editor cannot write back exactly is refused and nothing changes.

## Rename and move

For notes that Amby renames or moves, resolved inbound wikilinks are rewritten
in the form they were written in. A link by path (`[[Folder/Note]]`) gets the new
vault-relative path. A link by name (`[[Note]]`) gets the new file name when, after the
change, that name belongs to the moved note alone, and the full path otherwise; a move
leaves a still-unique name, or a title link (titles do not change on a move), as
written. Aliases and heading/block anchors are kept.
Only links resolved by the SQLite index to the moved note are changed, avoiding
unsafe rewrites of ambiguous text. Each changed source note is snapshotted
before the refactor; if a link rewrite fails, already rewritten source notes
are restored to their pre-refactor text.

Wikilinks and embeds in archived notes (not in the index) are found with the index's
own parser, so code, comments and frontmatter are skipped, and are rewritten only when
the name (title, path or file name) belongs to the moved note alone; a name that another
note also has is left as written. Alias, heading and block parts are kept.
In every file it rewrites, a wikilink inside code or a `%%` comment is left as
written; the same link in frontmatter (for example a relation property) is updated.

Exact textual references (Markdown links and embeds, Canvas and Excalidraw file
references) are updated only in normal vault notes and in the archive
(`.amby/archive`, so links work after a restore). Only Canvas and Excalidraw
files also have quoted paths rewritten; a quoted path in Markdown is ordinary
text and is left alone. The trash (`.trash/`), backups, history, recovery and
every other part of `.amby/`, `.obsidian/`, `.git/`, other hidden or reserved
folders and symlinks are never entered or changed. The preview counts exactly
the files that will be written. The rule lives in `refactor_may_enter`
(`crates/amby-core/src/index/refactor.rs`) and reuses `RESERVED_DIRECTORIES`.

A rename that changes only letter case is a real filesystem mutation. Amby
first verifies that the requested spelling resolves to the same filesystem
entry (rather than a distinct colliding file), then renames through a unique
sibling temporary path and rolls back if the final step fails. Bundle container,
main Markdown file, Canvas and Excalidraw sidecars follow the same two-step
path so they cannot be left with mixed names on case-insensitive filesystems. During a
case-only rename the CLI stages the note as `.amby-tmp-cli-<ULID>`; sync never uploads or deletes
such staging files.
