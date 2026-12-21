# Amby 0.1.11 — application quality and scale

## Current priorities · 2026-12-19

The 18 December decision puts shared application quality, scale and technical debt first.
The Android branch is merged. Keep mobile regression coverage while working on shared code.
The historical windows below explain earlier decisions. Use this table for scheduling.
The numbers refer to the 17 items in section 18 of the 15 December audit.

| Cycle                      | Progress on dev                                                                                                                                                          | Remaining work                                                                                                                                                      |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Stability               | 1–4. Sync preserves folder identity when siblings intervene. Reciprocal SQL errors surface. Rust advisories were reviewed. Watcher batches merge in linear time.         | Keep the regression tests. Fix confirmed data-loss or correctness issues before optimization.                                                                       |
| 2. Startup                 | 5, 9–10. Measured chunk alternatives, deferred Lucide and reduced emoji data. The CodeMirror split did not improve time to edit and was dropped.                         | 6. Compare repeatable timings and memory. Revisit startup only with a measured bottleneck.                                                                          |
| 3. Large vaults            | 7–8, 13. Cached folder counts, batched path queries, streamed cold indexing, link resolution, bounded search ranking. Tested synthetic 50k and 100k vaults.              | Cold and warm comparisons below. ID assignment batches history writes. Keep the existing discovery and conflict checks.                                             |
| 4. Documents and databases | 11–12, partly complete. Live admission reuse, one-pass word counts, page counts in cursors, batched reciprocal reads, prepared projection inserts, formulas and rollups. | Workspace projections and rebuild timings are below. Keep footnotes low priority unless save latency becomes visible.                                               |
| 5. Architecture            | 15 complete. Package manager and projection split. 16–17 partial. Idle sync uses one listing and ESLint enforces import boundaries.                                      | Typed database operations and all 24 import exceptions addressed below. Keep sync and cross-adapter checks. Review remaining low-level string errors incrementally. |

### Execution order

1. **Done — measure regressions (6).** Compare matching phases and sizes on the same host and profile with
   `node scripts/compare-scale-benchmark.mjs baseline.json candidate.json`. Re-run wall time or peak RSS increases
   over 10% under quiet conditions. Compare medians before making a decision. A single slow run is advisory.
   **Resolved 19 December:** three quiet 50k runs on `084ab384` took 15.58, 11.24 and 11.40 s for the
   cold open. The median of 11.40 s is 13.8% faster than the 13.22 s baseline, and peak RSS fell from 324 to 132 MB.
   Warm open fell from 3.07 to 1.77 s. The earlier 15.59 s was a first run with a cold OS file cache,
   which the first new run repeated. Discard the first run after generating a fixture.
2. **Done — narrow database pages (12, audit 7.3).** Queries accept optional `propertyIds`; omitted still
   returns full rows. Embedded tables with hidden columns request visible values only, existence checks
   request none, and CSV/SQL exports replay the query without a projection. On the 10k-row, 60-property
   fixture a 100-row page with six properties fell from 676,544 to 205,474 bytes (−69.6%) and from
   31.1 to 7.7 ms. That is one debug-profile run of `npm run db:benchmark -- --size 10000 --properties 60`
   on one host. Rust tests cover membership, order, totals, revisions, inverse relations, empty
   projections and stale cursors. Native contract tests cover the desktop adapter.
3. **Done — full database workspace (12).** Table, list, gallery, board and chart views request
   visible, grouping, chart-category and card fields, plus every files property while gallery covers show.
   Other layouts keep full rows. Peek and the row menu reload one row by exact `path` and accept it only
   with the same note ID and revision. Exports replay full rows.
   **20 December.** The native WebView mounted `useFullRow` on a metadata-only row. Rust rejected the
   raw path operand. JSON encoding fixed the reload, including a populated hidden inverse relation.
   The hook rejected stale revisions and wrong IDs. The full workspace UI was not driven.
   On the 10k × 60 fixture, `selectViewPropertyIds` for a table with columns 1–6 visible and
   hidden grouping field 9 selected seven fields. Serialized Rust query results (inline title
   ascending, first 100 rows) fell from 676,544 to 215,174 bytes (−68.2%). A separate exact-path
   reload of row 50 returned 125,204 bytes including the database summary and matched the full row.
   Preserve malformed-file errors before changing parsing.
   **Rebuild profile (19 December).** `npm run db:benchmark -- --size 10000 --properties 60 --profile scale`
   now reports `rebuildPhasesMs`. Three scale runs took 7.7–9.7 s. `replaceProjection` took 65–67%:
   about 600k `db_values` and FTS inserts, per-record revision inserts and formula and rollup passes.
   Reading notes twice took 22–23%: `discoverVault` and `loadInputs` each parse every note.
   A `sample` profile put 72% of `replaceProjection` in value inserts that maintain seven secondary indexes.
   The first optimization dropped those indexes inside the transaction and rebuilt them before formulas ran.
   Clean-run median `rebuildMs` 8.1 → 6.6 s (−18%), `projectionChecksum` unchanged. Cached revision
   inserts gained under 5% and were reverted. `computePhasesMs` now splits the rest: value inserts and
   index creation take about 2.1 s each, formulas 0.6 s and rollups 0.45 s. Skipping the per-note DELETEs of
   computed rows in full rebuilds gained 3.7% and was not kept. Per-note savepoints and upserts dominate the
   compute passes. Record loading now runs on up to four threads, as discovery does: `loadInputs`
   0.93 → 0.29 s, median `rebuildMs` 6.98 → 6.04 s (−13%), checksum unchanged. Keeping discovery's file
   bytes or YAML for reuse was rejected because it would undo the streamed-indexing memory gain.
   **20 December, scale profile.** Each variant started from the same unmodified baseline.
   All eighteen projections, including schema SQL, hashed to
   `b95a153e74c8b7f3ebe469943ee4bf8e2a15d1dc9bfe73f78350ef3e98e089a9`.
   The first sync after compilation took about twice as long as subsequent syncs. All runs count. Phase medians (ms) come from separate passes, so they do not sum to the total.

   | Variant                      | Rebuild runs (ms)      | Median | Discover |  Load | Replace | Commit | Inserts | Indexes | Formulas | Rollups |
   | ---------------------------- | ---------------------- | -----: | -------: | ----: | ------: | -----: | ------: | ------: | -------: | ------: |
   | Baseline                     | 6532.6, 5969.9, 5968.3 | 5969.9 |    811.2 | 292.6 |  4040.2 |  859.0 |  2128.5 |  2095.6 |    615.3 |   455.9 |
   | SQLite threads=3             | 6652.6, 6301.8, 6124.6 | 6301.8 |    817.2 | 296.7 |  4134.7 |  753.4 |  2140.3 |  2193.0 |    611.6 |   457.6 |
   | Cache SAVEPOINT and RELEASE  | 6639.8, 6549.1, 6054.0 | 6549.1 |    823.7 | 306.8 |  4076.8 |  739.9 |  2144.0 |  2098.2 |    629.4 |   449.2 |
   | Index after computed upserts | 6364.4, 5688.4, 5541.5 | 5688.4 |    822.7 | 304.2 |  3481.8 |  762.0 |  2118.2 |  2096.6 |    326.7 |   192.0 |
   | Baseline repeat              | 6810.2, 6345.5, 6117.1 | 6345.5 |    818.8 | 304.8 |  4108.4 |  739.1 |  2108.3 |  2084.6 |    605.0 |   456.5 |
   | Index after upserts repeat   | 6128.0, 5700.3, 5611.3 | 5700.3 |    857.5 | 311.2 |  3512.4 |  750.7 |  2111.2 |  2146.4 |    325.6 |   192.5 |

   Rejected parallel sorting and cached savepoint statements. Deferring the seven indexes
   until after computed writes gained 4.7% in the first triple, close to the 5% gate. Repeating
   both sides gave a six-run median of 6231.3 → 5694.4 ms (−8.6%).
   Keep the delay for full rebuilds only. Formula and rollup reads use the primary key.
   A failed rollup still clears only that note's rollup and publishes its diagnostic.
   Revisit index design only with a separate schema and query plan review.

4. **Typed database operations (14).** Property and option edits, values, row creation and duplication,
   views, database creation and rename, YAML sync, relation schema recovery, lookups, assets,
   rollups and undo/redo carry `Refusal`. Desktop reads the reason and CLI/MCP use the same
   reason or a more specific option/value code. Tests pin JSON, tool codes and messages.
   Format errors and direct filesystem reads now carry typed reasons. Layout upgrades and
   value-batch rollbacks are typed too. A failed history version no longer leaves a value batch
   journal behind, so the same operation can be retried. Relation completion and journal replay,
   value-batch UTF-8 and storage-key errors and four fixed desktop command errors now name their
   reason too; a test pins each against the old classification. The rest stays classified on
   purpose, because one path can produce sentences with different reasons: relation write
   rollbacks, the stored relation result, opaque SQLite, JSON and filesystem errors in desktop
   commands, `summary.rs` and row history. Convert those only when the underlying helper returns
   a typed error. The lossless YAML helpers now do: row creation and duplication, value batches
   and relation writes take the reason from `YamlBindingError`, so a property name such as
   "revision conflict" can no longer change it. YAML sync still uses the string wrappers. A pending relation journal reports
   `relation_invalid`; `recovery_required` would describe it better but changes the tool code.
5. **Measured follow-ups (11, 16, 17), first pass complete.** Keep full reconciliation when state is
   uncertain. Continue shared adapter and public plugin checks one boundary at a time.

**Sync pass counts, 20 December (16).** Two simulated devices with 300 files in 20 folders.
Counts are listings / entries / content reads at the receiving filesystem port.
Idle 1 / 320 / 0, one remote edit 2 / 640 / 2, one 15-file folder move 2 / 640 / 15,
ten simultaneous folder renames (150 files) 2 / 640 / 150. A local edit outside the moved
folders after the first listing raised reads to 152 and reached the peer on its next pass.
Keep the second scan after apply. It reconciles changed paths and late writes, and the move
reads verify file contents. Reconsider only with evidence for a safe way to detect concurrent changes.

**Markdown, 20 December (11).** The mixed fixture used to emit references even with definitions
disabled. Both fixtures now check for reference syntax. Run `AMBY_SCALE_BENCH=1 npx vitest run
src/components/workspace/editor/large-note.bench.test.ts --silent=false -t "round trips exactly"`.
For exactly 10,000 parsed blocks, median of three runs (two warmups and seven samples each),
untouched / first heading edited in ms including source formatting, excluding disk I/O:

| Source       | No footnotes | Reference near the start, definition at the end |
| ------------ | -----------: | ----------------------------------------------: |
| LF           |  4.23 / 4.43 |                                    4.12 / 18.85 |
| BOM and CRLF |  5.07 / 5.47 |                                    4.96 / 19.45 |

Both saves retained all other bytes including an external comment. Keep the whole-note
read-back after a footnote-bearing document changes. The extra 14 ms in this synthetic case
does not justify risking cross-block interpretation. Revisit with visible save delays on real notes.

**Storage parity, 20 December (17).** The shared drawing creation case failed in the browser
when a note and folder occupied the first two names. One browser helper now handles canvas
and sketch creation, using shared item validation and path joining. Both adapters skip the
note, folder and first drawing, create beside a selected note, and refuse invalid names.
Native allocation stays in Rust. Browser persistence is still limited to localStorage.

**Public plugin bridge, 20 December (17).** The package query type lacked the host's optional
`propertyIds`. A bridge test checks type parity, omitted / empty / selected IDs through the host
registry and the browser port's typed refusal. An actual `instanceof` check threw when a proxy
returned a different prototype for a class target. Bound constructors now allow the host prototype
for all three public error types. No IPC or API version change.

**Import boundaries and folder creation (17).** Removed 13 native import exceptions and 11
library-to-component exceptions. Storage owns generated command calls. The workspace registers
built-ins and supplies the public plugin runtime. The SDK and registries share view contracts
without importing UI implementations. Both adapters reject separators in a folder name before
creating it. The public plugin test exercises the same refusal through the shared registry.

**Warm opens after external edits (7–8, 13).** Run the ignored test
`AMBY_SCALE_SIZE=50000 cargo test --locked --profile scale -p amby-core --lib scale_bench_tests::warm_open_identity_changes -- --exact --ignored --nocapture`
on an idle host. A synthetic 50k vault retained all notes and all 500 database rows.
Three unchanged opens had a median of 1.381 s. Removing 500 IDs and duplicating 500 others
made the first open take 19.703 s, including 18.645 s in index sync. The next three opens
had a median of 1.804 s (sync 0.689 s vs 0.217 s before edits). Discovery alone took
0.747 s vs 0.800 s. The 500 warnings persisted until the fixture was restored. Profile
ID reconciliation separately before considering a discovery cache. This is one host and
one distribution of edits.

**ID assignment, 20 December.** Repeated the 50k test above on two fresh synthetic vaults
with separate `AMBY_SCALE_ROOT` directories under `target/`. Temporary timers around ID
assignment and SQL upserts isolated the first open after 500 missing IDs and 500 duplicates.

| Phase (seconds)                | Single snapshots | Batched snapshots |
| ------------------------------ | ---------------: | ----------------: |
| First open after edits         |           19.145 |            10.591 |
| ID assignment within that open |           16.955 |             8.372 |
| SQL upserts within that open   |            0.450 |             0.431 |
| Median of three later opens    |            1.754 |             1.774 |

Keep the existing history journal and atomic file writes. Publish versions in groups of up
to 64 files or 4 MiB of replacement text, with oversized notes handled alone. Recheck
each source before replacing it. The first open fell by 44.7% in this paired run. All
500 duplicate warnings remained and cleared after restoration. Later opens were similar.
SQL accounted for less than half a second, so leave the schema and duplicate checks alone.
No conclusion about other filesystems or edit distributions follows from one pair.

**Process-kill matrices, 20 December (data safety).** Value batches, reciprocal Relation schema creation
and two-way Relation value updates now abort a real child process at every atomic write, before and after
publication, then run activation recovery. Value batches passed 34 of 34 runs and Relation values 22 of 22.
Relation schema creation left an empty backup directory when killed before its journal was published, and a
retry with the same operation ID then failed with a raw `File exists`. History versions are now taken before
the directory is created, and activation or a retry moves such an orphan into `quarantine/`, never deleting it.
All 24 runs pass. Relation value journals had the same unpublished-backup window outside `atomic_write_bytes`,
which the hook cannot reach: a test that builds the orphan directly failed the same way and now passes with the
same quarantine. One `recovery_quarantine` helper now serves value batches, creative projects and both Relation
namespaces, keeping each caller's names (value batches `.1`, the others `-2`). A Relation journal that cannot be read or restored no longer stops the vault from
opening (owner's decision, 20 December): the databases it names become read-only for database writes and for
moving, renaming, deleting or archiving their files, in the core and the desktop commands, until a later
activation recovers it; an unreadable journal blocks every database but not notes outside them. Desktop file
commands refuse with the generic translated failure sentence; a dedicated storage code is still to do. The inventory of seven recovery journals
and the recommendation for a shared journal type are in the ignored `target/audit-p15/helium-report.md`.

### Android maintenance and release gates

The phone shell, native build, private vault, recovery and sync reached dev in `2915be31`.
The owner checked Back on W13. W14 added missing translations and passed the emulator tab-menu check.
Two disposable emulators covered interrupted transfers. Physical network transitions, background
restrictions, desktop-to-phone convergence, conflicts and disconnect still need a disposable test vault.
Release signing, APK updates and publication remain separate decisions. The local APK uses a test key.
See the [mobile roadmap](../../road/mobile.md) for product scope. No release action is authorized by this plan.

## Historical evidence and working agreements

### P-window whole-application audit · 2026-12-18 · android-0.1.11 (uncommitted)

Owner priority: shared application quality, scale and debt before more mobile polish. No commit,
push, merge into dev, version change or device install is authorized. Coordinator: Claude Opus in
`../amby-worktrees/android-0.1.11`. Briefs, agent reports and raw evidence: ignored `target/audit-p1/`.

- **Phase 1 inventory (Gemini Neon Low, `target/audit-p1/inventory.md`).** dev b2e844ae → working
  tree: 347 paths (43 shared Rust, 106 shared frontend, 73 Android-only, 121 docs/tests/tooling,
  4 prototype). F1 (`sync/core/src/engine/classify.rs` + `sync/sim/tests/folder_move_siblings.rs`),
  F2 (`src-tauri/src/watcher.rs`), F3 (`crates/amby-core/src/database/query.rs`), F4
  (`scripts/audit-rust.sh`) and the Lucide/emoji startup trims are present. All `w6-*` branches
  and the `w6b-*` scratch worktrees are superseded by this tree. `beta` differs from dev only by a
  0.1.10 release-note commit. The main checkout holds newer owner text in `docs/road/mobile.md`
  (2026-12-14 decision) and `docs/MAP.md`, plus the untracked December audit: keep them at merge.
- **Desktop-risk items to recheck before merging into dev:** `tauri.conf.json`
  `dangerousDisableAssetCspModification: ["style-src"]` applies to desktop; view-position recording
  runs on desktop too; `src/themes/areas/mobile.css` ships in desktop CSS (scoped selectors, size
  only); `src/lib/platform.ts` falls back to the user agent when `TAURI_ENV_PLATFORM` is unset.
- **Fixed C1 (correctness, large vaults).** Full index sync bound one SQL parameter per note in
  `DELETE FROM notes WHERE id NOT IN (…)`; bundled SQLite allows 32,766, so vaults above that
  failed every full sync. Now `delete_unseen_notes` binds one JSON array through `json_each`
  (`crates/amby-core/src/index/sync.rs`, test `index/delete_unseen_tests.rs`, wiring in
  `index/mod.rs`). Red on the old SQL ("too many SQL variables"), 130 `index` tests green,
  amby-core strict Clippy clean. Other dynamic `IN` lists are bounded (≤200 page rows, ≤4 keys).
- **Recovered from stash@{0} (sync data hygiene).** The CLI case-only rename staging file
  `.amby-tmp-cli-<ULID>` was not excluded by `is_temporary_name` and could be uploaded as a file.
  Applied the stash's rule and test (`sync/core/src/engine/rules.rs`,
  `sync/core/tests/engine_rules.rs`, note in `docs/vault-format.md`). Red then green; 406
  amby-sync-core tests pass; sync-core Clippy clean. The rest of that stash (`cleanup_staged`
  deleting nothing) is superseded by the integrated staging recovery. Keep the stash until review.
- **Backend scale findings (Claude Sonnet, `target/audit-p1/backend.md`, static analysis, ranked).**
  C2 every open rebuilds the whole database projection; C3/C4 per-note scans of FTS and value
  tables; C5 no index on `links.target_note_id` and other FK child columns; C6 bulk rename builds
  the title/path lookup once per note; C8 open walks the vault at least six times; C9 cold index
  holds all bodies (B1). Not yet measured — the scale harness below decides the order.
- **Frontend findings (Gemini Neon Medium, `target/audit-p1/frontend.md`).** Static initial JS
  is 2,940,280 bytes (53 files) at this tree. Tree rows count whole subtrees on every render; the
  Links panel filters every graph edge per keystroke even with the all-links dialog closed; Quick
  Open flattens the tree per keystroke; opening a note can parse the Markdown up to five times.
  `vendor-tiptap` (497 KB) is static via `module-host`/`plugin-contributions` and
  `use-property-actions` — bundle-only evidence, no startup claim until timed.
- **Scale harness (Sonnet wrote, coordinator ran).** `npm run scale:benchmark -- --sizes
1000,10000 [--profile scale|test] [--phases …]` generates deterministic vaults under ignored
  `target/scale/<size>/vault` (frontmatter IDs, nested Unicode folders, ~5 wiki links per note,
  tags, attachments, ~1% rows in 10 current-format databases with relation/formula/rollup) and runs
  each phase of `crates/amby-core/src/scale_bench_tests.rs` (fixture: `scale_bench_fixture.rs`) as
  its own process under `/usr/bin/time -l`. Profile `scale` = release without fat LTO. Results JSON:
  `target/scale/results-*.json`. Fixtures: 29 MB at 1k, 144 MB at 10k. Known gaps: no SQL statement
  counts; the fixture folder `target/scale/<size>` shares `target/scale/` with Cargo's profile dir.
- **Baseline, profile scale, macOS (2026-12-18 14:11):**

  | Phase (10k unless noted)                 | Wall        | Main steps                                                  |
  | ---------------------------------------- | ----------- | ----------------------------------------------------------- |
  | cold open                                | 3.15 s      | index sync 2.36 s, projection 0.29 s, discovery 0.26 s      |
  | warm open                                | 0.79 s      | projection 0.28 s, discovery 0.25 s, tree 0.15 s            |
  | 100 changed notes (point update)         | 1.69 s      | apply prepared updates 1.03 s                               |
  | 2,000 changed notes                      | 31.6 s      | apply 21.2 s (1k vault: 1.2 s for 990) → O(changed × N)     |
  | folder rename, 990 moved / 978 rewritten | 56.6 s each | link rewrites 31.5 s (~32 ms/note, fsync-bound), index 22 s |
  | folder rename at 1k (990 moved / 652 rw) | 22.2 s each | link rewrites 19.8 s; user CPU 6 s of 44.5 s wall           |
  | search, 50 terms                         | p95 27 ms   | p50 7 ms                                                    |
  | tree build                               | 155 ms      | peak RSS 84 MB on cold open                                 |

- **Measured causes.** (1) `links.target_note_id` has no index: `EXPLAIN QUERY PLAN` shows
  `SCAN links` for the per-note UPDATE and the FK `ON DELETE SET NULL`; point updates also rebuild
  the title/path lookup per note (`note_index.rs:806-815` → `links.rs:212`). (2) Each link rewrite
  calls `history::snapshot_before_write`, which loads, validates and rewrites the whole
  `history/manifest.json` (≈280 B per version, pretty JSON) plus a journal and the data file,
  each fsynced, before the note's own atomic write — O(k × versions) bytes and ≥4 fsynced files per
  rewritten note.
- **P3-FE1 done (Gemini Neon Medium, reviewed, `target/audit-p1/fe-scale.md`).** Folder counts are
  cached per immutable `TreeItem` (`folder-view-utils.ts`); rows receive `isSelected`,
  `multiSelectCount` and a stable `getSelectedIds` (`tree/sidebar-tree.tsx`, `tree/tree-row.tsx`);
  the Links panel memoizes its maps and filters and builds the all-links list only while that dialog
  is open (`panels/links-panel.tsx`); Quick Open and `[[` suggestions flatten once per tree
  (`sidebar-search.tsx`, `sidebar-search-tree.ts`, `orchestration/use-link-suggestion-sources.ts`).
  Skipped benchmark `src/components/workspace/scale-render.bench.test.tsx` (`AMBY_SCALE_BENCH=1`),
  happy-dom medians: Links filter, 10 keys 1,701 → 9 ms at 10k and 25,964 → 22 ms at 100k; Quick
  Open 627 → 363 ms and `[[` 1,058 → 637 ms at 100k; tree selection 45 → 31 ms. Coordinator rerun:
  120 tests in 15 files pass, `tsc --noEmit` and ESLint clean. Not yet checked in a browser.
- **P3-B4 measured (GPT Luna, `target/audit-p1/b4-editor.md`).** jsdom, 10k-block note (370 KB):
  compatibility admission 3.1–4.3 s, parse 0.66–0.85 s, unchanged serialize 1.1–1.6 s; repeat open
  still reparses (~0.7 s). Unchanged output stayed byte-identical with BOM and CRLF. 1k → 10k blocks
  costs 50–70× time for 10× input, so a step looks quadratic.
- **FIX-A done (GPT Luna, reviewed, `target/audit-p1/fix-a.md`).** `index/schema.rs` adds
  `idx_links_target_note` and indexes on the FK child columns `db_databases.attached_note_id`,
  `db_members.parent_note_id`, `db_values.note_id`, `db_relation_edges.source_note_id`
  (`CREATE INDEX IF NOT EXISTS`, rebuildable index only). `apply_prepared_index_updates` defers link
  resolution and resolves all changed notes against one lookup after the batch
  (`index/note_index.rs`); loop statements use the statement cache (`index/links.rs`). Tests
  `index/incremental_equivalence_tests.rs`: batched point updates equal a fresh full sync, and the
  reverse-link UPDATE uses the new index (EXPLAIN QUERY PLAN).
- **FIX-B done (Claude Sonnet, reviewed, `target/audit-p1/fix-b.md`).**
  `history::snapshot_batch_before_write` takes the lock, loads the manifest, writes one
  `snapshot-batch-journal.json`, the data files and one manifest; `apply_planned_wiki_rewrites_recorded`
  (`index/refactor.rs`) versions every planned note first and re-versions a note that changed since.
  Crash recovery removes data the manifest does not name (those notes were not yet rewritten). 9 tests
  in `history_batch_tests.rs`. Documented in `docs/vault-format.md` (Local history). Changed
  semantics: a failure writing note j leaves versions for all planned notes. Risk: the history lock
  is held for the whole snapshot phase (~10–30 s per 1,000 notes on this Mac), so a concurrent
  autosave version waits. Remaining cost is one file + directory fsync per data file and per note.
- **B4-FIX done (GPT Luna, reviewed, `target/audit-p1/b4-fix.md`).** CPU profile: table
  normalization re-split the whole source for every table and list item collection used
  `tokens.indexOf` per list (`tiptap/markdown-block-plugins.ts`). Now split once and pass the index.
  A footnote note skips the whole-note read-back only when every block is kept in sequence (output
  equals the source); any edit keeps the full read-back (`tiptap/markdown-block-source.ts`). New
  1k-block byte guards for LF, CRLF+BOM, with/without footnotes and a single-block edit
  (`markdown-block-source.test.ts`). jsdom 10k blocks (391 KB): parse 1,208 → 123 ms, unchanged
  serialize 766 → 31 ms, admission 3,576 → 677 ms (admission still grows ~26× for 10× input).
  Checks: 917 tiptap/editor tests, `tsc`, ESLint, 37 editor WebKit cases.
- **After FIX-A/B, profile scale (14:42, quiet reruns for open):**

  | Phase                          | Before      | After                 |
  | ------------------------------ | ----------- | --------------------- |
  | 10k: 2,000 changed notes       | 31.6 s      | 3.6 s                 |
  | 10k: 100 changed notes         | 1.69 s      | 0.38 s                |
  | 10k: folder rename (both)      | 110 s       | 30.4 s                |
  | 1k: folder rename (both)       | 44.5 s      | 21.9 s                |
  | 10k: rewrite per linked note   | ~32 ms      | ~10.5 ms (fsync)      |
  | 10k: cold / warm open (3 runs) | 3.15/0.79 s | 3.18–3.89/0.71–0.73 s |

  Index sync on cold open is ~6% slower with the extra indexes; acceptable for the point-update gain.

- **C2 warm-open design (Claude Sonnet, `target/audit-p1/c2-design.md`, not implemented).** Open
  walks the vault 8 times; discovery reads every `.md`. A stale projection is NOT display-only:
  `database/mutations/support.rs:94-114` trusts `db_diagnostics` for duplicate note IDs, workshop page
  moves trust `db_members`/`db_relation_edges` (`project/text.rs`). So skipping the rebuild needs a
  fingerprint of stat tuples incl. ctime/inode, a dirty trigger, a code hash and a racy-timestamp
  guard, and must stay off on Windows. Recommended first: (A) discovery reads only database
  containers and takes other notes from the synced index; (B) one walk for discovery and the stamp.
  Gain at 10k is at most ~0.28 s of 0.73 s; larger for database-heavy vaults.
- **P4-DEPS (Gemini Neon Low, `target/audit-p1/deps.md`).** Tauri 2.12.5 and plugins aligned with
  JS packages; bundled SQLite has FTS5/JSON1. Duplicates (Mermaid 11 inside
  mermaid-to-excalidraw +836 KB, Excalidraw's nested Radix, markdown-it 14/15, highlight.js) are all
  in deferred chunks: install size, not startup. `vendor-tiptap` (497 KB) is the only large static
  duplicate-free chunk worth timing. CI: `release.yml` installs `stable` via dtolnay but
  `rust-toolchain.toml` still pins 1.100.0 for cargo; `release.yml`/`audit.yml` use `node-version: 22`
  instead of `.nvmrc`; `sync-gates.yml` lacks `--locked` in two steps. Recommendation: fix the CI
  pins (done in this window: `.nvmrc` in release/audit, `--locked` in sync-gates); no dependency upgrades now.
- **C12 done (Claude Sonnet, `target/audit-p1/open-walks.md`).** `vault/tree.rs` sorts with
  `sort_by_cached_key` (one stat per entry instead of per comparison, same key); order pinned by
  `vault/tree_order_test.rs`. **C2-B tried and reverted:** one listing for both discovery passes and
  the stamp gave no measurable gain (content reads dominate) and changed edge behavior under
  concurrent edits; `database/discovery.rs` and `database/projection.rs` equal HEAD again.
- **B4-ADMISSION done (Gemini Neon Medium, reviewed, `target/audit-p1/admission.md`).** The
  remaining quadratic step was `serializeFragment` (`tiptap/markdown-serializer.ts`): every block
  appended to one growing string that later code copied. It now flushes completed top-level output
  into chunks above 4 KB, keeping the last two characters (all `out` reads in prosemirror-markdown and
  Amby's escapes use at most those) and clearing the heading/line offsets only between closed blocks.
  `markdown-serializer-flush.test.ts` compares flush boundaries after headings, lists, tables, code,
  hard breaks and footnotes, plus 8 large variants, byte-for-byte with the old algorithm. jsdom,
  16k blocks (640–666 KB): normalization 1,250–2,500 → 34–36 ms; admission 1.8–3.3 → 0.56–0.60 s,
  now linear.
- **FIX-B lock hold reviewed (coordinator).** The batch keeps the history file lock while it
  writes the journal, one fsynced data file per note and the manifest. In the app this adds no
  wait: renames/moves (`commands/mutations.rs:1634`) and note saves (`commands/notes.rs:172,223`)
  already hold `mutation_gate` for the whole operation, so autosave waited for the full rename
  before FIX-B too, now for a 3.6× shorter one. Only a CLI/MCP history write that starts during an
  app rename waits for the snapshot phase instead of interleaving. Accepted.
- **COLD-INDEX v2 (Claude Sonnet, `target/audit-p1/cold-index.md`).** 50k cold sync split (ms, one
  instrumented run): file reads 3,973; exists + delete-by-path 2,199; note upsert + FTS 2,968;
  `resolve_links` 4,902; tags 1,057; links extract + SQL 1,396; parse 238; walk 175; commit 373. One
  data transaction; pragmas WAL, `synchronous=2`, `cache_size=-2000`. The wall-vs-CPU gap is mostly
  system time (user 9.0 s, sys 8.0 s); no major faults or block I/O. **Kept:** `prepare_cached` for
  the per-note statements (user CPU after sync 7.9 → 5.4 s at 50k). **Rejected by the coordinator:**
  a 32 MB page cache for large cold builds (+40 MB RSS, desktop-only branch and a magic threshold,
  wall gain within noise; it works against B1). Next structural step: `index/links.rs:229-236` runs
  one uncached UPDATE per link (250k at 50k) after a full `SET NULL` pass.
- **REVIEW-P (GPT Luna, read-only, `target/audit-p1/review-p.md`):** no defect found in C1, FIX-A,
  FIX-B, the sync rule, B4, the serializer flush, the frontend changes, C12 or the harness guard;
  source review only. Added evidence: Gemini's corpus differential test runs every repository
  Markdown fixture across flush boundaries (79 cases, 0 mismatches, admission decisions equal).
- **Delivered to dev (owner's go-ahead 2026-12-18 late evening; pushed, CI Verify/Sync started).**
  `b2e844ae..443a902b`, eight commits built in the temporary worktree `../scale-dev` (branch
  `scale-fixes`, from dev) and fast-forwarded into dev in the main checkout: `e7bd2bf2` index (C1,
  FIX-A, `prepare_cached`), `73ccc2ff` history (FIX-B), `d744b9fc` sync staging rule, `2cdfecd1`
  editor (B4, B4-ADMISSION), `a4add2d2` workspace + tree (P3-FE1, C12), `bee72b6f` scale benchmark,
  `e4af662e` CI pins, `443a902b` changelog. Android hunks were left out (`tree-row.tsx` touch handling,
  `package.json` `test:browser:phone`, the staging-recovery part of `docs/vault-format.md`). Checks on
  the dev-based tree: amby-core 1,210, amby-notes 1,058, amby-sync-core 406 passed; strict Clippy
  for amby-core and sync; rustfmt; typecheck; lint; build; docs:check; Vitest 1,243; WebKit desktop
  e2e 162. The main checkout's uncommitted `docs/MAP.md`, `docs/road/mobile.md`, its planning line
  in `updates/upd_next.md` and the untracked `amby-audit-2026-12-15.md` and
  `docs/road/audit-follow-up.md` (15 Dec copy) are untouched. This worktree still holds the same
  changes uncommitted; they equal dev's commits, so a later merge of this branch only meets
  identical hunks.
- **Final quiet measurement, profile scale, 2026-12-18 ~18:40 (`target/scale/results-*.json`):**

  | Phase                    | 10k before → after | 50k after           |
  | ------------------------ | ------------------ | ------------------- |
  | cold open                | 3.15 → 3.2–3.9 s   | 18.4–21.3 s, 331 MB |
  | warm open                | 0.79 → 0.63 s      | 3.3 s               |
  | 100 changed notes        | 1.69 → 0.26 s      | 0.67 s              |
  | 2,000 changed notes      | 31.6 → 2.4 s       | 3.4 s               |
  | folder rename, both ways | 110 → 30 s         | 41.5 s              |
  | tree build               | 155 → 42 ms        | 206 ms (was 730)    |
  | search p95 / p50         | 27 / 7 ms          | 67 / 31 ms          |

  Before C1 a 50k vault could not finish a full index sync at all.

- **Checks on the final tree (all pass):** `cargo test --locked -p amby-core` 1,248 passed;
  `cargo test --locked -p amby-notes` 1,096 passed; amby-sync-core 406 passed; strict Clippy for
  amby-core and sync-core; rustfmt on every touched Rust file; `node scripts/check-bindings.mjs`
  (bindings unchanged by this window); `npm run typecheck`; `npm run lint`; `npm run build`;
  `npm run docs:check`; Vitest 1,307 passed in editor/tiptap/tree/panels/search/orchestration;
  Playwright WebKit desktop 163 passed and webkit-phone 23 passed. Not run: `npm run verify`,
  native desktop build (no IPC, Tauri config or permission change in this window), device checks.
- **Files changed in this window** (on top of the earlier uncommitted tree): Rust
  `crates/amby-core/src/index/{sync,mod,schema,links,note_index,refactor}.rs`,
  `index/{delete_unseen_tests,incremental_equivalence_tests}.rs`, `history.rs`,
  `history_batch_tests.rs`, `vault/tree.rs`, `vault/tree_order_test.rs`,
  `scale_bench_{tests,fixture}.rs`, `lib.rs`, `sync/core/src/engine/rules.rs`,
  `sync/core/tests/engine_rules.rs`; frontend `folder-view-utils.ts`, `tree/{sidebar-tree,tree-row}.tsx`,
  `panels/links-panel.tsx`, `sidebar-search.tsx`, `sidebar-search-tree.ts`,
  `orchestration/use-link-suggestion-sources.ts`, `tiptap/markdown-block-{plugins,source}.ts`,
  `tiptap/markdown-serializer.ts` and their new/extended tests, two skipped benchmarks; tooling
  `scripts/run-scale-benchmark{,.test}.mjs`, `package.json` (`scale:benchmark`), root `Cargo.toml`
  (`[profile.scale]`), `.github/workflows/{release,audit,sync-gates}.yml`; docs
  `docs/vault-format.md`, `tests/MAP.md`, this file, `updates/upd_next.md`.
- **2026-12-19 handoff.** Link resolution and its changelog landed on dev in `11942015` and
  `d1d81b6d`. Claude reported a green Verify run and 125 passing index tests in this checkout.
  The subsequent empty-index streaming change is local to the main dev checkout. On generated
  vaults with IDs, peak process RSS for cold open fell from 324 to 141 MB at 50k. At 100k it was
  274 MB cold and 266 MB warm, with 500,000 links, 663,519 tags and no warnings. Warm open took
  4.07 s, including projection. Discovery alone measured separately took 2.61 s.
- **2026-12-19 dev follow-up, uncommitted.** The main dev checkout has the shared fixes
  only. No Android merge. Compare both worktrees before integrating. Keep the owner’s local docs.
  - At 100k generated notes, four discovery workers reduced median reopen time from 4.39 to
    3.19 s. Separate runs measured tree construction at 660 → 343 ms and unchanged index refresh
    at 737 → 391 ms. Discovery still reads every Markdown file for duplicate-ID diagnostics.
  - Empty indexes buffer a late missing-ID suffix of up to 256 notes and 8 MiB. A busy write lock
    or a larger suffix rolls back to preflight. With the last ID missing in 2k notes the time fell
    from 452 to 253 ms. For 100 notes at the history cap the batch now publishes two manifests
    instead of 101. Directory fsync behavior is unchanged.
  - Quick Open and wiki suggestions cache normalized keys and retain the best matches. They
    still scan the candidates. Large Live documents reuse one exact admitted body with a private
    copy per editor. Tree rows measure truncated names on hover.
  - F1–F4 were ported selectively from `4f664f37`. Seven folder scenarios and four reciprocal
    relation tests failed before the fixes. Afterward 406 sync-core tests, 71 simulation cases,
    361 database tests, 19 watcher tests, 62 storage checks and 27 native peer checks passed.
    In a debug benchmark, merging 10k unique events fell from 183 to 4.5 ms. Both Rust lockfiles
    and production npm audit reported no vulnerabilities. Eight desktop warnings stay visible.
- **Desktop review in the Android checkout.** The style exception applies to desktop. A new
  macOS WebView check verified both style forms and blocked a nonce-free script (64 native
  checks passed). Build platform takes precedence over user agent. Mobile CSS defines two
  global safe-area variables. Position capture is shared, with throttling on mobile. The focused
  suite passed 27 unit and 38 desktop and phone WebKit cases.
- **Resume and connectivity.** Five host tests passed, including a new two-vault relay test
  in `src-tauri/src/sync/session_tests.rs`. A root notification arrived while A was offline.
  After reconnect the retry preserved independent edits on A and B. Further passes left the
  server head unchanged. This covers the session after the Android resume notification.
  The actual WebView lifecycle and handoff between Wi-Fi and cellular still need a device.
- **Next actions.** Rebuild before device testing. Check three-button navigation contrast on
  Android 36 and HyperOS, network transitions and startup/frame timing on disposable data.
  Desktop simulations cover interrupted transfers and lost commit responses. They do not
  establish mobile lifecycle behavior. Device installation and delivery remain separate decisions.
- **Reproduce:** `npm run scale:benchmark -- --sizes 1000,10000 --profile scale` (add 50000 when
  20+ GB are free; `--phases cold_open,warm_open,…`; `AMBY_SCALE_ROOT=target/<dir>` for a separate
  fixture set, only inside `target/`). Frontend: `AMBY_SCALE_BENCH=1 npx vitest run
src/components/workspace/scale-render.bench.test.tsx src/components/workspace/editor/large-note.bench.test.ts`.
- **Agents (second pass, 2026-12-18 evening; all finished, none running):** GPT Luna `review-p` (read-only independent review of every P-window diff, `target/audit-p1/review-p.md`), Claude Sonnet `cold-index` (B1/B2 v2, fixtures in `target/scale-sonnet`). Earlier: Gemini Neon (agy `--sandbox`), Claude Sonnet (`claude -p` with rtk-aware
  allowlists) and GPT Luna (`codex exec -s workspace-write`) all completed tasks; briefs and reports
  stay in `target/audit-p1/`. Luna refused source edits until the common brief named the write scope
  explicitly.
- Free disk was 42 GB at start and 38 GB at the end. Scratch worktrees `w6b-*` hold ~172 GB of
  Cargo targets; deleting them needs the owner's approval (auto mode refused).
- **Integration strategy for the rest of this branch into dev (Android work; not merged — the shared P-window fixes already went in, see above).**
  1. In this worktree, commit the uncommitted tree as reviewable commits, in order: shared Rust
     correctness (C1, CLI staging rule, FIX-A, FIX-B), shared frontend scale fixes (P3-FE1, B4,
     B4-ADMISSION, C12), scale tooling (harness, benchmarks, maps), then Android/mobile work (W6–W10), then
     docs/changelog. Commit 4f664f37 already mixes W1–W5 shared fixes with Android; keep it whole.
  2. Before merging, rerun on the integrated tree: `npm run build`, `npm run typecheck`,
     `npm run lint`, `npm run docs:check`, `cargo test --locked -p amby-core`,
     `cargo test --locked -p amby-notes` (src-tauri), sync workspace tests, desktop WebKit e2e
     (`npx playwright test --project=webkit`, 163 passed on 2026-12-18), `npm run rust:test` to
     confirm `src/lib/bindings.ts` regenerates unchanged, and one native desktop build.
  3. Merge `android-0.1.11` into dev from the main checkout with its uncommitted
     `docs/MAP.md`, `docs/road/mobile.md` (newer owner decision of 2026-12-14) and untracked
     `amby-audit-2026-12-15.md` preserved. Take this worktree's `updates/upd_next.md` and
     `docs/road/audit-follow-up.md`, then re-add the main checkout's `docs/MAP.md` link line.
  4. Regenerate rather than hand-merge `src/lib/bindings.ts`, `src-tauri/gen/schemas/*`,
     `lucide-catalog-data.ts` and `emoji-lookup-data.ts` if they conflict.
  5. Keep `stash@{0}` until its remaining hunks (sim `vfs.rs`, `cleanup_staged` comments) are
     confirmed superseded; its sync rule is already applied here.

### W10 Android theme contrast, title motion and reading position · 2026-12-18 · android-0.1.11

- Continue in `../amby-worktrees/android-0.1.11`. Keep accumulated changes. Use Herdr
  `hc` with Gemini Neon and Claude Sonnet for implementation and review. No push or version bump.
  W9 is installed on the Poco. W10 artifacts and emulator captures live in ignored `target/w10/`.
- Checks passed with 111 targeted unit tests, 29 WebKit cases including reduced motion,
  TypeScript, lint and the ARM64 build. On Android 36 the status icons changed correctly in
  both mismatched themes. The three-button Taskbar still
  draws white buttons on white in light mode. Disabling native contrast enforcement did not
  correct it. That experiment was reverted in source. Rebuild before any device delivery.
- Next project-wide checkpoint: compare F1–F4 in local commit `4f664f37` with `dev` at
  `b2e844ae`, separate shared fixes from Android packaging and recheck desktop behavior.
  Preserve local edits in both checkouts. B1–B10 remain conditional on measurements.

- On the Android 36 emulator, a dark Amby theme with light Android settings made the status
  icons nearly invisible. The shell now samples the editor background on theme changes and
  tells Android which icon contrast to use. Older WebViews can still supply insets alone.
- The title animates its two margins from the previous visual position. This keeps the text
  and border proportional as the path opens or closes. WebKit checks intermediate widths in
  both directions. The shell skips the tween under reduced motion.
- The mobile position recorder saves the first offset immediately, then batches updates for
  up to 100 ms. Background capture, note changes and unmount flush the last offset. Pending
  writes check both the vault and the saved record. Desktop behavior stays unchanged.
- Local comparison with fake timers and the same DocumentEditor harness, 60 events spaced
  16 ms apart, followed by session capture. The workspace received 60 callbacks in both runs.
  Position store notifications dropped from 60 to 11 and both final offsets were 300 px.
  This measures store activity only. Keep startup and frame timing as separate measurements.

### W9 Slow scrolling · 2026-12-18 · android-0.1.11

- W6c already let the note fill the space under the islands. A slow drag on AmbyW4Arm
  (97 px over 1.7 seconds) moved the note while leaving the islands visible. The previous
  comparison required more than eight pixels in one scroll event.
- Measure travel from the last turning point and keep the first 24 px clear. Duplicate
  editor and capture events leave the distance unchanged. The header and bottom use the
  same 210 ms phone transition and respect reduced motion.
- The hook regression failed on the old implementation. The new WebKit case scrolls four
  pixels per frame and reverses one pixel per frame, checking both opacity endpoints and
  an unchanged viewport.
- Android Back left both rows hidden after the editor scrolled to reveal a low caret. On keyboard
  dismissal, resume from the last observed position and ignore resize scrolls until new input.
  Tab changes still start from zero. The emulator reproduced the problem before the fix. After
  the fix, the current line stayed above the toolbar, Back restored both rows and the same slow
  drag hid and revealed them again.
- All 79 mobile unit tests and 27 WebKit cases passed, including dismissal via the keyboard
  toolbar. Typecheck, lint, maps and the production build passed. Installed the signed test APK
  on the Poco in place and verified the package digest and cold launch. Gesture and typing
  checks used the isolated Android 36 emulator.

### W6c note chrome and motion · 2026-12-18 · android-0.1.11

- Owner report: a background band under the header and bottom islands covered the note, and the
  shell had almost no motion. Cause: the island clearance was padding on the content container,
  and `MainActivity.kt` padded the WebView by the system bars. Clearance now lives inside each
  scroller (`--amby-mobile-chrome-*`, plus scroll padding for caret reveal). The WebView is edge to
  edge; a small bridge (`AmbyAndroid.insets()`, `native-insets.ts`) feeds the bar heights because
  Android WebView reports zero safe-area insets. Opaque editor-coloured strips cover the status and
  gesture bars, as in the prototype.
- Motion: phone presets (160 / 210 / 270 ms, prototype ease) beside the desktop ones, applied to
  sheets, side panel, keyboard toolbar, search, tab strip, islands, toasts and note switches.
  Inventory: `target/w6b/kept/w6c-motion/motion-inventory.md` (local).
- Verification: Vitest 4,954 in 573 files, phone WebKit 19, desktop WebKit 18, typecheck, lint,
  docs, Android check. Release-type test APK (disposable key, versionCode 1011) checked on the
  AmbyW4Arm emulator (text under islands, hide on scroll down, show on scroll up, sheet enter and
  exit) and installed over the previous test build on the owner's Poco with the owner's explicit
  permission (2026-12-18 00:31, checksum matched).
- Open: status-bar icon colour follows the system night mode, not the app theme (dark app theme on
  a light system gives dark icons on a dark strip); IME caret reveal under the new clearance needs a
  device check; the title island width does not tween when the path expands.

### W8 Android sync and provider checks · 2026-12-17 · android-0.1.11

- Both an empty and a populated vault failed first activation with `backup_unsafe_entry`.
  Inside the app process, Android exposed `/data/user/0` as a link. The missing backups folder
  prevented canonicalization. Resolve its existing profile parent on a missing path and keep
  link checks on receipt paths and vault contents. The Unix alias test failed before the fix.
- Recheck with two disposable Android 36 ARM64 emulators and the debug APK. Start the repository
  sync server on loopback with an empty data directory and temporary registration. Route each
  emulator through its own loopback reverse port and a local HTTP test proxy. Create one throwaway
  account, sign in on the other device and enable the same space. Verify a backup on each device.
- Seed a small binary, wait for both copies and replace it with 10 MiB of random bytes. Hold the
  first successful part response and force-stop the sender package. The server sequence stayed
  at 2 and the receiver retained the old bytes. Restart the sender, pause the receiver after
  about 1 MiB of the blob response and force-stop it. The published file still held the old bytes.
  After restart both SHA-256 digests matched the replacement, the sequence was 3 and both clients
  were idle with zero conflicts. The fresh temporary file stayed local to the receiver as expected.
- A test DocumentsProvider returned valid JSON through the system picker. Back returned null.
  Revoking the grant during open changed the permission check from granted to denied and rejected
  the import without crashing. This checked the native command, not the wording of a UI notice.
- Android instrumentation invalidated the test sync alias with populated encrypted preferences.
  Status reported `keychain_unavailable`. Reset removed the connection and preserved the file hash.
  A new local account remained signed in after restart. Reset also succeeded on healthy stores.
  The test server, port forwards and helper apps were removed from service.
- Host checks passed with 35 backup tests, one process restart test, ten import tests, strict
  Clippy, Rustfmt, the production build and 21 WebKit cases. APFS skips the invalid UTF-8 test.
  The Poco received the signed test build in place. Its APK digest matched and the activity opened.
  No personal account, physical-device interruption or production server was used. Physical network
  changes and vendor background restrictions remain untested.

### W7 Android recovery and credentials (historical, see W8 above) · 2026-12-17 · android-0.1.11

- Integrated the two W6b experiments from w6b-reset and w6b-recovered. Archive lists interrupted
  writes by recovery ID. Restore creates a separate copy without replacing existing files and keeps
  the recovery entry. Deletion requires its own confirmation.
- Android Sync settings can stop sync and clear local sign-in and AI credentials. The keyring
  library retains open stores. Reset enumerates and verifies deletion of their entries. For an
  unopened store it uses the named store deletion API. Test destructive actions on disposable
  devices only.
- Host checks passed with 4,941 Vitest tests and 2,617 Rust tests, strict Clippy, TypeScript and ESLint.
- Production build, binding export check, Rustfmt and maps passed. WebKit passed 15 phone cases
  and six desktop settings cases. An obsolete SDK reference from a removed worktree blocked Java
  compilation. Rebuilding the Tauri Java task without the Gradle daemon or configuration cache
  resolved it. Android still reports unused Rust code and deprecated Java 8 source/target warnings.
- AmbyW4Arm ran the signed ARM64 release build. Archive previewed a synthetic staging file,
  restored a copy and kept the source until confirmed deletion. Secure reset succeeded with an
  empty store. The restored note reopened with the expected text after both operations.
- Updated the Poco in place with the same test key and verified the installed APK SHA-256 against
  the build. Cold launch showed the existing note, two tabs and bottom controls. No credential
  reset on the phone. This is a local test build only.
- Follow-up checks need a disposable account for two-device sync across process death, a populated
  Android Keystore with an invalidated key, and a document provider with revoked access.

### W6b integrated handoff (historical, see W7 above) · 2026-12-17 · android-0.1.11

- The integration checkout includes Android Back handling, the keyboard toolbar and caret reveal,
  per-document position restoration, mobile search and files, shorter draft delays, failed-import
  notices and native display-name lookup. The main window has Android-only listener permissions.
  Keep desktop permissions unchanged. Do not copy the restore checkout's temporary console traces.
- Two failures found during integration now have regression tests. Back mistook landscape height
  for a keyboard after rotation. Restoring a scroll offset hid the header and bottom actions on a
  cold start. A restore with the session option disabled intentionally opens no tabs. When enabled,
  a transient empty tree cannot replace a nonempty saved session with an empty list.
- Android 36, disposable AmbyW4Arm emulator, 320 × 640. Back dismissed the open menu without
  leaving the app. A real IME displayed the formatting strip. Home immediately after typing saved
  the test text to Markdown. The Photo action opened the system picker, called the display-info
  plugin and inserted a PNG whose SHA-256 matched the source. A force-stop 350 ms after typing
  left a recovery draft. On restart Restore wrote the text to the note and cleared the draft.
  This single timing check gives no guarantee for termination before the first draft write.
- The final debug APK reopened the scrolled note with both bars visible, opened the menu immediately,
  closed it with Back and returned to the same note after backgrounding. The final Vitest run passed
  4,925 tests in 566 files. Typecheck, lint, production build, Rustfmt, 10 import tests, strict Clippy
  and project maps passed. The Android build retains nine unused-code warnings.
- Mobile WebKit passed 15 scenarios including caret, rotation, tab switching and a relaunch with
  visible controls. The desktop WebKit baseline in the same window passed 18 scenarios.
- Remaining device work includes the full Android package force-stop against a second sync device,
  revoked provider access and timing on physical hardware. The separate secure-store reset and
  staging archive experiments remain isolated in w6b-reset and w6b-recovered. Neither is required
  for the editor and lifecycle handoff. No installation on the owner's phone or publication.

### W6 continuation (historical, see W6b above) · 2026-12-17 · android-0.1.11 at 79be581b

The integration checkout already contains Android CI and the Keystore changes. The working tree
includes the changes from 8ae17992 (recovery scope), ad7b0b6e (lazy startup), 75652cae (mobile shell),
9aa0fa2d and the interrupted editor edits. Do not apply those patches twice. Preserve the separate
uncommitted dev documents during any future integration.

- The second review found two regressions. Sync cleanup now uses the shared 24-hour recovery policy
  instead of deleting siblings. Canvas resets remove the matching legacy fallback only on an edited key.
- A1 slices 1–2 now run together. The shell selects the touch profile and the active editor publishes
  navigation, notices and history actions. A pointer that crossed the drag threshold remains a drag
  even if it returns to its starting point. WebKit exercised note creation, undo, redo and a tab switch.
- The startup candidate defers Source, AI and History and skips the phone emoji warmup. Remeasure the
  combined app on a device before claiming a launch gain. The W6 measurements below predate these changes.
- Integrated checks on December 17: 4,810 Vitest cases, 18 WebKit cases (two phone), 137 focused
  Rust tests, strict Clippy for the desktop and core packages, lint, typecheck, docs and production build.
  The unsigned ARM64 release APK built with nine Android unused-code warnings. Static JS was 2,918,116
  bytes in 53 chunks. Device launch time for this version remains unmeasured.
- A1 navigation now uses shared search, editor menu actions and on-demand side panels. The build
  target takes precedence over user-agent detection. WebKit passed 21 scenarios including five phone
  cases. The gesture case dispatches synthetic touch and context menu events.
  The navigation build passed 4,817 Vitest cases, lint, typecheck and production build. The unsigned
  ARM64 APK rebuilt with nine Rust warnings. The compiled shell check resolves to true on Android.
- A1 drawer follow-up on December 17. Both panels track the finger after 8 CSS pixels, reserve
  the outer 20 pixels for system navigation and settle by distance or flick speed. The release
  threshold is 32% of drawer width or 0.45 CSS pixels/ms. The Android emulator showed partial
  movement during Live drags and both panels opened and closed. WebKit passed 22 scenarios
  including tracking and cancellation. The Poco allowed installation and screenshots but denied
  ADB input injection. A repeated emulator swipe in wrapped Source now opens Files. Installed
  the signed test build over the previous Poco app and verified the restored note and frameless
  layout on its screen. Keep physical gesture feel and long-press dispatch on the device checklist.
- Phone controls follow-up. The section chooser now overlays the open panel, and a long press
  offers Move or Cancel. The native workspace picker uses saved records. The vault manager and
  picker group matching owner-profile Android paths for display only. Arbitrary external folders
  still require a separate Android storage design. Opening the Android folder command again would
  only select the default private vault. WebKit exercised the tabs sheet and manager at 320 CSS
  pixels. After isolating the file row hold timer, the emulator displayed the file actions,
  the section move menu, a single private vault entry, the manager, and both tab close buttons.
  Checks passed for 4,823 Vitest cases, 24 WebKit cases, lint, typecheck and the project map.
  The select boundary permits the system picker only in the mobile vault selector.
- W6 backend follow-up, 2026-12-17. Android photo, attachment and JSON pickers read transient
  `content://` streams in Rust. Limits are 100 MiB per attachment and 8 MiB per text import.
  Four anonymous files may wait for import for up to 15 minutes. A vault switch invalidates
  existing handles. Opaque image IDs use a detected extension. Other opaque IDs fall back to
  `asset.bin`. No persistent URI grant or external vault access was added.
- The headless ARM64 emulator passed 25 atomic filesystem tests. The sync simulator passed 95
  crash, folder and rule tests, including restart after commit and after local publication.
  The host HTTP and SQLite scenario checks active staging, recovery after 24 hours and exclusion
  of both from the second vault. AI and sync secrets already use separate Android namespaces.
- Android main-window resume now queues a full content rescan on the active watcher generation.
  A running sync session receives one root notification through its normal debounced scheduler.
  Check a suspended WebView with a dirty note and a concurrent edit on the second device on the
  next Android run. The index test fixtures use exclusive per-run directories after two parallel
  tests picked the same timestamp and shared a SQLite database.
- W6 process restart check, 2026-12-17. On macOS and the Android 36 ARM64 emulator, a local
  HTTP server and two temporary vaults survived four child-process exits during one transfer.
  The child exits after the first uploaded part, after server acceptance, after writing a partial
  download and after local publication. The parent reopens SQLite and checks the old and new
  bytes, one server change, one history snapshot, no conflict and no leaked staging file on
  the sender. Test-only checkpoints are compiled out of the shipped application.
- The wider Android 36 run passed 140 tests across the mobile commands, sync sessions, SQLite
  state, vault filesystem, watcher batches and real-port scenarios. The two ignored entries
  are a manual benchmark and the worker invoked four times by the restart test.
- To repeat on the host, run `cargo test --locked -p amby-notes --lib interrupted_transfer_recovers`.
  For a headless ARM64 emulator, configure the NDK compiler and linker and run
  `TAURI_CONFIG='{"identifier":"local.amby.spike"}' CARGO_PROFILE_TEST_DEBUG=0 cargo test --locked --target aarch64-linux-android -p amby-notes --lib --no-run`.
  Push the reported test executable to a disposable emulator under `/data/local/tmp`, make it
  executable and set `TMPDIR` and `HOME` to that directory. Run it there with the same test filter.
  Keep the server and client in the emulator. No app installation or access to a personal vault is needed.
- Next: verify safe areas, keyboard, note notices and back navigation on an isolated Android device.
  Verify long-press dispatch and the swipe threshold in WebView. Finish native Back handling and the
  keyboard toolbar. Exercise a real Android provider (photo, JSON, cancel and revoked access).
  Force-stop the app during upload and download against a disposable local sync server and check
  convergence across two devices. The headless test covers the sync engine and the real Android filesystem.
  It does not exercise Activity lifecycle callbacks, the WebView, or a full package force-stop.
  No signing, device installation or publication is implied by this handoff.

### W5 handoff · 2026-12-16/17 · dev b2e844ae

22:05–01:00 Helsinki, closed early at the Anthropic weekly reserve. Opus 5.5 coordinated, reviewed, integrated and
kept this plan. Sonnet 5.5 medium built, signed, launched, implemented and measured the Android work. Gemini 4 Neon
Medium (agy) delivered M2, M3, the startup scan, the emulator matrix, the mobile prototype, three research passes,
a cross-model guard review and the round-2 mobile guards. Codex/Luna stayed idle: OpenAI weekly 20% and
short window under 25% were below reserve. Nothing was committed, pushed, tagged or promoted.

| Workstream    | Verified outcome                                                                                                                                                                                                                                                                                                                           | Evidence                                                       |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------- |
| A2 packaging  | tauri-build writes `tauri.settings.gradle` only under `TAURI_ANDROID_PROJECT_PATH`, which the CLI sets. BuildTask runs the local CLI. ARM64 debug APK builds; static checks pass                                                                                                                                                           | Android `target/w5/report.md`                                  |
| A2 launch     | Disposable debug key (owner-authorized, emulator only). Onboarding renders; cold start median 290 ms (5 runs); app-private data only; no outbound traffic                                                                                                                                                                                  | `target/w5/launch/`                                            |
| Shell guards  | Automatic and manual update checks, window size restore and resizing skipped in a mobile WebView (two rounds, red-first). Back on the root screen backgrounds the app: tao's `exit()` raced RenderThread and aborted                                                                                                                       | `target/w5/s1/`                                                |
| A3-0          | Seeded vault: 9 files byte-identical after open, BOM/CRLF kept, edits survive force-stop, watcher in background and foreground, conflict and recovery notices, WAL index                                                                                                                                                                   | `target/w5/a3/`                                                |
| A3-1          | Mobile `open_vault` creates or reuses one vault at `no_backup/Amby/vaults/Amby`, granted like a picked folder. 4 host tests (red shown afterwards). Note persists through force-stop and relaunch                                                                                                                                          | `target/w5/a3-1/`                                              |
| Backups       | `allowBackup=false` plus backup and data-extraction rules excluding every domain; package flags lack ALLOW_BACKUP. Owner-delegated data-safety decision: restore via sync only                                                                                                                                                             | `target/w5/a3-1/backup/`                                       |
| M2, M3a, scan | Static JS 4,396,988 → 3,529,303 bytes (Lucide catalog deferred, emoji table, canvas type-only import). Android timing unchanged within noise                                                                                                                                                                                               | `target/m0a`, `target/mscan-fix/`                              |
| M1-B          | Rolldown groups cut 293,450 more bytes but no launch gain (macOS 20×, emulator 7×). No gain on the Poco X5 Pro either (W6). Rejected; patch kept in `target/integration-w1-w5/mscan-fix/`                                                                                                                                                  | `target/m1b/`, Android `target/w5/m1b/`                        |
| Style scan    | Generated icon data excluded from Tailwind sources; 6 stray utilities left the CSS; boundary test mirrors it                                                                                                                                                                                                                               | this tree                                                      |
| Release build | Release-profile APK 50.7 MB (debug 498 MB), stripped, 16 KiB aligned. Emulator medians over 7 launches: tree 847 ms (debug 1259), editable 1309 ms (1709), PSS 148 MB (~183). No release signing config yet                                                                                                                                | Android `target/w5/rel/`                                       |
| Integration   | All Android source changes now also live in this tree. rustfmt; amby-core 1,207 tests; 65 focused amby-notes tests; strict Clippy; 3,776 Vitest plus 41 focused after round 2; WebKit e2e 24/24; typecheck, lint, build, docs pass                                                                                                         | `target/w5-int-*.log`, `target/w5-e2e-final.log`               |
| Final smoke   | Combined debug APK on the emulator: install, onboarding, vault, two notes; intact after force-stop, `am kill` and relaunch; Back backgrounds; no panic, abort or desktop-only warnings; owner-only files, no staging leftovers, no ALLOW_BACKUP                                                                                            | Android `target/w5/final/`                                     |
| A1 design     | Owner decisions and screen map approved. Prototype ready for owner review at Д.8                                                                                                                                                                                                                                                           | `/private/tmp/ambyw5/m2/design/mobile-prototype/`              |
| A4-0 secrets  | `android-native-keyring-store` 2.0.0 + `keyring-core` (Android-only deps, MIT/Apache) back `SecretStore` on Android: AES-256-GCM Keystore key without user auth, app-private prefs. Host tree has neither crate. Emulator: survives force-stop and relaunch, gone after `pm clear`, plaintext nowhere on disk. Temporary self-test removed | Android `target/w5/a4-0/`, `target/w5-keystore-verified.md` §7 |
| A3-2 files    | Android pickers return `content://`; five call sites mapped onto `tauri-plugin-fs` streams. 0.1.11 needs only photo and text import; exports later; plugin packages stay desktop-only                                                                                                                                                      | `target/w5-android-files.md`                                   |

**Quota use.** Anthropic: first session 4% → 88% by 00:35 (reset 00:40), second session 3% at 00:44; week
64% → 76% used, under the 80% ceiling (reset Dec 17 16:00). Google: week 83% → 74% left, five-hour 100% → 96%
(reset Dec 22). OpenAI unused (weekly 20%, short window under 25%).

**Housekeeping.** At the owner's request the disk went from 1.4 GB to about 117 GB free: stale Cargo build-script
outputs and incremental caches, eight finished worktrees (their uncommitted diffs and files archived in
`target/w5-archive/`), superseded APKs, measurement binaries and test-profile WebKit caches. Real app data and the
`amby-notes` cache were kept. Deleting `/tmp/amby-501-*` also removed the running Amby's CLI socket; restarting Amby
restores it. macOS `tmp_cleaner` deletes `/tmp` files untouched for three days, so a verified safety copy of all
three trees' uncommitted work is in `~/Codding/amby-worktree-backups/w5-2026-12-17/` (README explains restore).

**Blockers.**

- Phone verification needs the owner's phone and permission.
- Mockup approval (Д.8) gates all A1 shell code. The owner has four prototype questions open.
- A4 sync tests need a disposable local self-host server reachable from the emulator; never production services.
- `src-tauri/gen/android/` (BuildTask, debug signing, MainActivity Back, backup rules) is untracked; the owner must
  decide where the tracked Android template lives before it can be committed.
- The temporary `local.amby.spike` ID, the disposable key and the 498 MB debug APK are spike-only.
- Worktrees live in `/private/tmp` and are exposed to the three-day cleaner; keep the safety copy current or move them.

**Guard review (Neon, cross-model, verified by Opus).** Confirmed: the window-state hook and the manual update check
were still active in a mobile WebView (fixed in round 2 with red-first tests; the final APK logs neither warning). Dismissed with evidence: "vault outside
`no_backup`" (Tauri 2.12.5 `PathPlugin.kt:64-66` resolves `dataDir`, the app root) and "window show may abort startup"
(the app starts on the emulator). Recorded for A1/A3: pickers return `content://`; `system_open` falls back to
`xdg-open`; Start Over calls the desktop-only process relaunch; detached windows and title-bar actions; desktop
permissions in `capabilities/default.json` are not platform-scoped; `isMobileShell()` relies on the user agent.

**A3-3 whole-or-nothing publish (done).** Android denies hard links, so every no-replace publish took the copy
fallback, which streams into the final name; a kill mid-copy could leave a truncated note. Android now copies into a
staging sibling, syncs it and publishes with `renameat2(RENAME_NOREPLACE)`; the prepared source stays. Red-first host
tests 18/18, emulator test binary 19/19 on the EACCES path, full amby-core suite 1,207 passed. Desktop unchanged.
A kill mid-copy can leave a `.amby-tmp-*` staging file, which watcher and sync already ignore; cleanup is open.

**CSP finding (pre-existing, desktop too).** Tauri 2.12.5 adds a nonce to `style-src` on every platform
(`manager/mod.rs:96-104`), which makes browsers ignore the configured `'unsafe-inline'`. Two `<style>` injectors are
refused: emoji-mart (harmless: `picker-styles.ts` already adopts the vendored sheet) and `react-style-singleton`
under Radix modals, whose scroll-lock styles never apply, so the page behind a modal likely still scrolls. Neon
recommends `dangerousDisableAssetCspModification: ["style-src"]`, which keeps the script nonce. It is a security
configuration change: decide in W6 with a native build and a modal scroll check (`target/w5-agent-notes/agent-report-csp.md`).

**Next dispatch (W6).**

1. Owner: review the prototype and answer its four questions (Д.8). Only then Neon starts A1 navigation and screens,
   Opus reviews, Sonnet wires native pieces.
2. Sonnet: A3-2 photo and text import from `content://` through `tauri-plugin-fs` streams into the existing atomic
   import, tests first (`target/w5-android-files.md`). Then stale `.amby-tmp-*` staging cleanup on Android startup.
3. Sonnet: A4-1 route AI credentials through `SystemSecrets` on Android; then A4 sync against a disposable local
   self-host server on the emulator, interrupted-write scenarios first. Never production services.
4. Opus: decide the style-src nonce fix above; scope desktop-only permissions in `capabilities/default.json` by platform before A5; decide a Rust-provided
   platform flag to replace the user-agent check if A1 needs it.
5. Luna (when OpenAI allowance is above reserve): second-opinion review of A3-1, A3-3 and A4-0.
6. With the owner's phone and permission: install the release-profile APK signed with the disposable key, repeat the
   M0-A probe and the final smoke, and test the kept Rolldown patch.

### W6 phone check · 2026-12-17 · Poco X5 Pro

The owner authorized a test on their phone: Poco X5 Pro 5G (redwood), Android 14, HyperOS 2.0, arm64. Wireless
debugging used the isolated ADB server on port 5087 with the phone's mDNS name. Only the spike app
`local.amby.spike` and one temporary folder in `/data/local/tmp` (removed) were touched; the device log was never
cleared, and only the app's own process lines were read. HyperOS needs **Install via USB** on, or `adb install`
fails with `INSTALL_FAILED_USER_RESTRICTED`.

Release arm64 build from `android-0.1.11` at c37ff601, debuggable for fixture seeding only, disposable key. Seven
cold starts per variant with the W5 startup fixture; medians:

| Variant                       | Window (`am start`) | Rail     | Tree     | Editable | PSS     |
| ----------------------------- | ------------------- | -------- | -------- | -------- | ------- |
| A, first set                  | 486 ms              | 1,845 ms | 2,059 ms | 2,534 ms | ~207 MB |
| A, control set                | 489 ms              | 1,883 ms | 2,113 ms | 2,557 ms | ~188 MB |
| B (Rolldown groups), runs 3–6 | 525 ms              | 1,893 ms | 2,106 ms | 2,559 ms | ~186 MB |

- The phone is about twice as slow as the emulator (rail 790 ms, editable 1,309 ms). Most of the time to the first
  control is JavaScript start-up, so A1 start-up work should target it.
- B gives no gain on the phone either; its first three runs after installation were slower (warm-up). B stays
  rejected.
- First launch shows the language step in 732 ms. A saved edit survives a force-stop; no `.amby-tmp-*` remains; no
  panic, FATAL, FORTIFY or crash-buffer entries.
- **Finding:** the WebView draws under the status bar, so the top bar overlaps the clock. The A1 shell must apply
  safe-area insets (or the activity must stop drawing edge to edge).
- **Style CSP fix (owner approved):** `dangerousDisableAssetCspModification: ["style-src"]`. A measurement-only probe
  inserted a style element, a style attribute and an inline script. Before: all three blocked, 7 style refusals per
  run (emoji picker, CodeMirror). After: both styles applied, 0 style refusals, the inline script still blocked;
  the start-up scenario passes on the phone (2 runs) and the emulator (3 runs). This Android WebView words the refusal
  "Applying inline style violates…", so W5's "Refused to apply…" grep counted 0 on the phone.
- Evidence: `target/w6/phone/` (scripts, runs, logs, screenshots).

### Resume W6 · Opus coordination handoff

**Where to resume.** Since 2026-12-17 all W1–W5 work is committed on the local branch `android-0.1.11`
(from dev at b2e844ae; not pushed, not merged): sources, this plan, the combined changelog, the generated
`src-tauri/gen/android/` project and `design/mobile-prototype/`. Its one worktree is
`~/Codding/amby-worktrees/android-0.1.11`, outside `/tmp`. Its ignored `target/` holds the SDK, emulator and
scripts (`target/w4`, relocatable through `$PWD`), Android evidence (`target/w5`) and the earlier integration and
prototype evidence (`target/integration-w1-w5`, `target/m2-w5`). The `/tmp` worktrees were removed after their
content was verified in the branch.

**First check.** In the worktree run typecheck, `cargo fmt --all --check`, the focused Rust tests
(`amby-core atomic_fs`, `amby-notes` `sync::secrets mobile_vault updater state`) and `npm run docs:check`. Then
source `target/w4/env.sh` and rebuild with `target/w5/s1/build.sh`; it can pick the release APK
first, so sign the fresh debug APK. Unset `RUSTUP_HOME` for host Clippy. Use only the isolated emulator on ADB port 5087.

### W5 checkpoint · 2026-12-16 · dev b2e844ae

21:20–21:22 Helsinki. Codex generated the isolated Tauri Android project with
the temporary local.amby.spike identifier. Its template requests SDK 37.
Installed Android 37.0 and build tools 37.0.0 beside the existing SDK 36.
Gradle 9.6.1 starts with the isolated JDK 21. Android cargo check passed
with nine unused CLI warnings. The Gradle wrapper version check does not
verify the complete build. No APK, signing, Activity launch or device changes.

Short allowance reached its reserve. Next, verify Tauri Gradle integration
including tauri.settings.gradle and debug packaging in the isolated tree.
Signing requires explicit permission. Keep the emulator separate from physical
devices. A2 remains open.

### W4 follow-up · 2026-12-16 · dev b2e844ae

21:00–21:10 Helsinki. After SDK acceptance, Codex installed the stable tools
in the isolated Android worktree. No product integration or signing. The
earlier W4 license and native compiler blockers are resolved.

- **A2 builds.** Rust 1.100.0, NDK r29, API 24 diagnostic compiler, SDK 36.
  Locked offline default builds passed for amby-core, sync proto, core and
  client. The ARM64 AOSP API 36 emulator ran the linked library probe with
  in-memory SQLite, BLAKE3 and offline client construction. No server request.
- **Storage.** Three of 14 tests initially failed with EACCES from hard links
  in a writable emulator directory. Android now uses the existing exclusive
  copy fallback on this link error. All 15 passed, including a new prepared
  source preservation case and concurrent strict rename. These tests run
  under the emulator shell identity. Repeat in app-private storage.
- **Shell.** Desktop dialog, menu, CLI and plugin initialization needed
  platform guards. Mobile rejects desktop folder requests. With the temporary
  identifier `local.amby.spike` the Tauri debug library built and loaded
  on the emulator. JNI Rust_onCreate resolved but was not invoked. Nine
  unused CLI warnings remain. No APK, Activity launch, phone or UI approval.
- **Desktop controls on the Android branch of work.** 14 state and updater
  tests, 62 live storage cases, two WebKit cases, frontend build, strict
  library Clippy, formatting and navigation passed. The separate integrated
  desktop tree still owns the extra Obsidian case.
- **Next.** Keep A2 open. Confirm the application ID before packaging, review
  remaining desktop command access and verify Activity startup before A3.
  The emulator and its isolated ADB server were shut down.

### W4 checkpoint · 2026-12-16 · dev b2e844ae

19:44–19:55 Helsinki. A2 remains isolated from W1–W3. Sonnet advised on the
link check and Neon on ELF inspection using generic questions. Luna reviewed
platform branches and identified the Android rename risk. Codex reproduced it
in compiler output, changed the isolated spike and ran the checks.

**A2 partial.** JDK 21 runs in the isolated worktree. No existing SDK license
acceptance was found. The NDK, default arm64 builds, emulator and device
checks are pending. The macOS control library initialized an in-memory SQLite
index, verified a BLAKE3 vector and constructed an offline sync client. Its
export returned zero. Android test targets type-checked for sync/proto and for
sync/core with the diagnostic blake3/pure feature only.

The strict rename path for Android selected a metadata check followed by plain
rename. The isolated patch uses renameat2 with RENAME_NOREPLACE. Android arm64
compiler output confirms the syscall. The atomic module tests type-checked for
Android. The concurrent publication test ran on macOS only. All 14 atomic tests,
strict core Clippy, formatting and frontend build passed. The full core library
suite passed 1,191 cases and ignored six. Two Trash permission failures passed
separately outside the sandbox with disposable fixtures.

**M1 screening.** Six launches per build rotated through all six orders with
the W3 fixture. Both candidates passed 21 WebKit cases each. Median milliseconds
below are screening data only. Neither candidate improved editable time. Keep
the current configuration pending Android evidence.

| Omitted manual rules              | Static JS bytes | Editable | First Source | Typing |
| --------------------------------- | --------------: | -------: | -----------: | -----: |
| None                              |       4,403,448 |    718.5 |           39 |   26.5 |
| Both CodeMirror groups            |       4,109,738 |    740.5 |         40.5 |     27 |
| Both CodeMirror groups and Tiptap |       3,942,487 |    730.5 |         38.5 |   23.5 |

Removing only CodeMirror core increased startup JS to 4,598,764 bytes.
Removing only its language group saved 51 bytes. Removing only Tiptap left
4,236,208 bytes. All three kept CodeMirror view in the startup graph.

**Next.** After SDK license approval, supply the isolated NDK and run
`bash target/w4/build-android.sh` from the Android worktree. Verify a linked
arm64 library and the race on a disposable Android filesystem. The shell
still registers the desktop-only single-instance plugin and menu callback.
Keep the 18–24 window forecast until device checks. No A3 or delivery.

### W3 handoff · 2026-12-16 · dev b2e844ae

14:59–15:11 and 19:28–19:35 Helsinki. Work paused at the OpenAI reserve and
resumed for final checks after an observed reset. The isolated integration tree includes the reviewed Canvas,
Sketch and code block changes together with W1–W2. A regression test reproduced
a missing sibling note on ordinary Excalidraw files. Only the Obsidian wrapper
now skips loading its own note layer. Both cases pass. Build, types, lint and
610 focused tests passed. No changes were delivered to dev.

**A2 partial.** In a separate worktree, Rust 1.100.0 targets Android arm64.
The sync protocol built offline. Sync core built only with the diagnostic
`blake3/pure` feature. Default core builds stop at blake3 and the sync client
at aws-lc-sys because Android clang is missing. Configure the NDK and retry
the default builds before A3. The JDK, SDK and emulator are also outstanding.

**M1 experiment.** Static JS went from 4,403,448 bytes across 58 files to
3,771,468 across 59 with automatic splitting. CodeMirror view left the static
graph. The production Vite configuration remains unchanged. On the combined
revision, 20 launches per variant used the W2 macOS WebView procedure and
alternating order. Both first launches were slow and remain in the sample.
The 8 ms median improvement in time to edit is too small to justify a change
without checking Android. Values below are median / p95 in milliseconds.

| Interaction         |     Current |   Automatic |
| ------------------- | ----------: | ----------: |
| Interactive tree    | 598.5 / 657 | 591.5 / 614 |
| Editable note       |   714 / 776 |   706 / 773 |
| First Source switch |   35.5 / 37 |     36 / 37 |
| First picker        |   73.5 / 82 |   68.5 / 76 |
| Typing              |   29.5 / 31 |     29 / 31 |
| Warm reopen         |     65 / 67 |     67 / 72 |

**Storage and browser checks.** GPT-6 Luna reviewed the sketch path. Codex
added an exact path assertion and an Obsidian drawing case to the live
storage suite. All 63 cases passed, including a raw SHA-256 comparison of
the saved BOM and CRLF bytes and a stale writer rejection. Each build passed
seven editor, plugin and layer checks, ten icon checks and two drawing
round-trips through the toolbar. A shortcut probe initially failed because
the canvas lacked focus. Focusing it first passed on both builds. The GUI
checks use WebKit's browser adapter. Native storage uses a separate fixture.

**Next window.** Sonnet was idle during the final checks. Automatic review
blocked external source review by Neon. Keep the 18–24 window Android
estimate until a device is measured. In the isolated A2 tree, check
`rustup target list --installed` with its local Rust home, configure the
Android NDK compiler and archiver, and repeat the locked default builds
for crates/amby-core and sync/{proto,core,client}. No device or emulator
checks ran. Defer A3, mobile UI implementation and production chunk changes.

### W2 handoff · 2026-12-16 · dev b2e844ae

14:04–14:39 Helsinki. Final testing and reporting began at 14:22. Closed early
near the shared OpenAI reserve after completing the planned checks. W1 and W2
remain uncommitted in the isolated integration tree. No delivery or version changes.

**F1 closed for desktop.** Sonnet 5.5 reviewed the native timeout and proposed
the wait helpers. Codex reproduced false timeouts with an injected clock jump
and an upload followed by an empty pass. Both W1 timeout timestamps coincided
with macOS wake events. This supports a timing explanation without proving
that sleep was the sole cause. The native harness now uses monotonic deadlines,
captures upload events before writes and checks the actual peer note contents.
A separate failure on the third run exposed a file visible before the watcher
batch finished. Both devices now wait for the required notifications.
No runtime sync behavior changed in W2. Real suspend and resume was not forced.

- Seven wait tests passed. Five isolated native passes succeeded after the
  watcher adjustment, then ten out of ten with exact peer checks, 27 steps each.
  Native storage passed 62 cases. Folder and quota regressions passed 12 cases.
- Build with manifest, typecheck, lint, formatting and docs checks passed.
  Strict native-contract Clippy found four existing unwraps in test code.
  After correcting them, feature and workspace Clippy passed. Vitest passed
  471 tests including the seven wait cases. WebKit passed 15 Source, icon and
  tree cases. The manifest analyzer passed three Node tests.

**Android design inventory.** Gemini 4 Neon High drafted the
[screen map](../../road/android-screen-inventory.md). Codex checked the desktop references
and condensed the draft. The five design decisions and approval remain open.
No shell implementation, phone installation or workshop changes.

**M0 desktop.** GPT-6 Luna measured both manifest graphs. Codex independently
reproduced the counts and ran the native comparison reviewed by Sonnet.
Run `npm run build -- --manifest`, `node scripts/measure-startup.mjs dist`,
then `node scripts/measure-native-startup.mjs 20` on macOS. Raw samples remain
under the ignored target directory. Both variants use the same Vite production
profile and instrumented debug Tauri host. Each process gets a new WebView
profile and a single synthetic note with standard preferences, onboarding
complete and sync off. Alternate the order. The OS cache remains warm.

| Metric                                |           Current |         Automatic |
| ------------------------------------- | ----------------: | ----------------: |
| Static JS files / bytes               |    58 / 4,396,988 |    59 / 3,764,992 |
| Deferred JS files / bytes             |  304 / 16,649,561 |  303 / 17,282,063 |
| Static / deferred CSS bytes           | 376,500 / 216,281 | 376,500 / 216,281 |
| Launch to interactive tree, ms        |       607.5 / 634 |       597.5 / 631 |
| Launch to editable note, ms           |       726.5 / 753 |         726 / 757 |
| First Source switch, ms               |           36 / 40 |           37 / 39 |
| First icon picker, ms                 |         77.5 / 93 |           78 / 88 |
| Synthetic insertion to two frames, ms |           27 / 30 |           28 / 30 |
| Warm reopen, ms                       |         66.5 / 71 |           67 / 71 |
| Host RSS after closing tabs, KiB      | 152,096 / 153,216 | 151,776 / 152,896 |

Time and RSS show median / nearest-rank p95 for 20 runs per variant. Host
RSS excludes WebKit subprocesses. Synthetic insertion does not measure keyboard
hardware. Installed size and signed release performance remain unmeasured.
Keep current chunking. The 14.4% static JS reduction gave no clear advantage
for the first editable note. Android needs a separate baseline.

**W3.** Start A2 in isolation with `rustup target list --installed` and check
the SDK, NDK, JDK and emulator before building for `aarch64-linux-android`.
Only adb was found among the Android tools. The Rust target was missing.
Sonnet owns the build spike, Neon can continue design after approval and Luna
can assess startup boundaries independently. Retain the 18–24 window Android
forecast pending toolchain and device evidence. W1 and W2 together covered
all four fixes and the desktop baseline. B1–B10 remain deferred.

### W1 handoff · 2026-12-15 · dev b2e844ae

The first attempt ran 16:07–16:13 Helsinki and stopped on request. The autonomous
window started at 16:13:37. Final checks ran 20:43:37–20:46:27.
Extra native runs ended at 21:31:29, 18 minutes past the planned stop after
large host clock jumps. The integration worktree is detached and uncommitted.
The initial owner changes to the documentation map, mobile plan, pending updates,
audit and schedule remain in the main checkout. No release actions.

- **F1** · Claude Sonnet 5.5 proposed the classifier and simulator. Codex corrected
  the test harness and strengthened identity checks before applying the fix.
  GPT-6 Luna and Gemini 4 Neon High reviewed the move logic. Replaying the
  final tests against dev reproduced seven failures in ten cases. All ten pass
  with the fix, including an explicit root record. Seed `0xF10001`
  merges a concurrent edit at the moved path in both orders with unchanged IDs,
  no tombstones and no second-cycle upload. The two existing quota/rename tests
  and 406 core tests passed. One corpus generator is intentionally ignored.
  Another 76 simulations passed across `classify_survivor`, `folders`,
  `survivors_classify_scan`, `survivors_apply_decide`, `opus_review` and
  `large_commit_t4`, including a 2,500-file move and a 6,000-file initial upload.
- **F2** · GPT-6 Luna implemented and measured the batch merge. Codex switched
  to borrowed path and generation keys after measuring duplicate-heavy bursts.
  Sonnet and Luna reviewed the real CLI append probe. All 20 watcher tests passed
  including the manual benchmark. Five warm test-profile medians in milliseconds
  for old → new were 1.765 → 0.458 (1k unique), 196.394 → 4.587 (10k unique),
  2.167 → 1.811 (10k events on 100 keys) and 4.106 → 1.826 (200 keys).
  Every timed result matched the original ordering, generation and latest kind.
- **F3** · Gemini 4 Neon High supplied the reciprocal query patch and tests.
  Codex reproduced four failures on the original code. All 24 query tests now
  pass. Sonnet reviewed error propagation. Codex added checks for mirrored values,
  specific SQL failure paths and a single localized alert cleared by retry.
  The database suite passed 359 tests. Both normally ignored probes passed
  separately. On a disposable 10k-row fixture, the first 100 rows took 15 ms.
  Relation lookup p95 was 7.15 ms over 270 samples. These are local test-profile
  observations without a timing gate.
- **F4** · Codex reviewed the all-target trees and both lockfiles. The
  [policy](../../security-advisories.md) records 15 removals, three retained IDs,
  eight remaining maintenance warnings and the separate B9 dependency paths.
  Luna reviewed the exception list and final watcher index. Both audit scripts and the separate sync advisory check passed.

Section 7 commands ran in the integration checkout. The focused Vitest selection
covered 862 tests in 96 files. Both WebKit tree-reveal tests passed. The first
native sync run reached the deletion dialog and stalled because the test omitted
the current password. The updated harness checks both fields against a disposable
account. Both native runs then passed (27 sync steps and 62 storage cases).
Build, ESLint, docs navigation, Rust formatting, strict Clippy and sync lint passed.
The release-profile `amby-sync-simrun` folder simulation passed all 5,460
consecutive seeds from 15794177 to 15799636 inclusive, in 546 groups of ten,
with no transport retries. The first usage checkpoint was late after a host
clock jump. Later checks stayed above the subscription reserves.

The integration diff covers the classifier and simulator, watcher and native CLI
probe, reciprocal query and Rust/UI tests, native sync harness, advisory script
and policy, three local maps, pending updates and this handoff. No IPC, lockfile,
wire format or persisted data changes. M0–M5, Android and B1–B10 remain untouched.
All 17 final commands passed once. Across five final native sync runs, three
passed all 27 steps. Runs 2 and 3 timed out after B observed the deletion,
while waiting for the final pass and acknowledgment. Clock jumps coincided
with the timeouts but causality is unproven. All four storage runs passed 62/62.
The result logs take precedence over a shell progress line that captured the
exit of the timestamp command. F2–F4 are complete. F1 remains in review.

W2 first action for the coordinator: rerun `npm run test:native:sync-vault`
on an awake host with disposable profiles. Inspect `tests/native/sync-vault.tsx`
and compare pass timestamps with B's acknowledgment before changing timeouts.
Allow one follow-up window for this check. In parallel start M0 per section 5 with
`npm run build -- --manifest` in a fresh isolated worktree. Luna owns the
measurement script and fixtures. Retain the estimate of 3–5 distributed
performance windows pending hardware measurements and the second window review.

## 1. Coordination checklist

On an explicit request to implement, the designated coordinator reads the current AGENTS.md, [route map](../../ai/MAP.md),
[guidelines](../../ai/agent-guidelines.md), this schedule and the latest handoff. Confirm dev, record HEAD and
working changes. Preserve the owner's changes, especially mobile.md and the local audit. Check for fixes
already landed. Use the current execution order at the top of this file. Select the first unfinished card with all prerequisites met. Reproduce before changing code.
Do not start all backlog items when asked to run the first batch.

1. Check agents, permissions and quotas as in section 2. Record actual start and stop times in Helsinki time.
2. Assign one writer per file. Use separate disposable worktrees based on the same recorded dev revision
   when available. Otherwise use disjoint paths in the shared checkout and serialize integration tests.
   Never assume an uncommitted fixture in a different checkout is visible. Transfer the reviewed patch explicitly.
3. Give each agent the common brief below plus its card, exact write scope, commands and stop time.
   For persistence, indexing, moves or serialization, read [vault format](../../vault-format.md) and
   [Markdown compatibility](../../markdown-compatibility.md). Sync work also follows [the sync plan](../../sync-plan.md),
   especially section 6. Use disposable fixtures. Never use a personal vault, production server or real credentials.
4. Collect failing evidence before fixes to data behavior. Compare the diff with the contract. Reject weakened
   assertions, hidden errors and unrelated cleanups. Ask a different agent to review the highest-risk case.
5. The coordinator owns integration, shared files, maps, updates/upd_next.md and the combined build. Run section 7.
   Record the handoff even if a worker runs out of quota. No commit, push, promotion, version bump, signing or
   publication without the corresponding owner instruction.

### Dispatch brief

```text
Work on <ID> only, based on dev <SHA>, in <directory>. Read AGENTS.md and the relevant
route, contract and tests. Write only <paths>. Other agents own adjacent files.
Outcome: <observable result>. Required cases: <card cases>. Deadline: <local time>.
First report the baseline and failing test or measurement. Preserve the data contract.
Then implement the smallest change in scope, run <checks>, and inspect the diff.
Stop at a contract change, conflicting edit or quota threshold. Do not delegate further.
Return ID, changed paths, before/after evidence, exact commands and pass/fail/skip counts,
remaining risk and next action in at most 12 lines. No release actions or shared log edits.
```

## 2. Staffing and subscription controls

Planning assumption: one paid subscription at about USD 20 for each provider, USD 60 total per month.
There are three independent accounts across providers. No extra credits, metered API work, automatic paid
fallbacks or account switching are budgeted. If a client uses API billing, pause that lane and keep the others busy.

| Worker            | Launch route                                                  | First responsibility                                    | Independent review                     |
| ----------------- | ------------------------------------------------------------- | ------------------------------------------------------- | -------------------------------------- |
| Claude Sonnet     | Claude Code with the confirmed Sonnet selection on Claude Pro | F1 classifier and simulation, then M1 editor boundaries | F3 error propagation, A4 resilience    |
| Gemini Neon       | Antigravity via agy, select the exact Neon ID from agy models | F3 database query, M2 icons, mobile fixtures            | F1 sibling cases and F2 event contract |
| GPT Luna          | Codex agent with gpt-6-luna if available                      | F2 watcher, F4 evidence, M0 measurement and M3 assets   | Reproduce benchmark and check diffs    |
| Codex coordinator | Current session, shares the OpenAI budget with Luna           | Scope, review, F4 decisions, integration and reporting  | Resolve cross-layer failures           |

Check model availability again at dispatch. The built-in Codex agent list alone cannot launch the other two providers.
Use their local authenticated clients when authorized for the project. Verify the selected model in each result.
Use interactive clients with normal permissions, or their supported print modes for bounded briefs.
Do not disable approval checks. Do not send private vault data, tokens, full logs or unrelated repository files.
If a client is unavailable, record it, keep the same tests and assign its next independent card to a free
worker within the remaining capacity. Report actual model substitutions. Never count another provider's
quota as consumed when only Codex ran.

### Capacity check before each window

| Provider  | Check                                         | Constraint                                                                                                                                                                      |
| --------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Anthropic | Claude Code /usage or Settings → Usage        | [Claude Pro](https://support.claude.com/en/articles/8325606-what-is-the-pro-plan) has five-hour and weekly limits. Chat and Code share usage.                                   |
| Google    | agy usage, agy models, Antigravity View Usage | Check the [Gemini pool](https://antigravity.google/docs/overview/) and both displayed periods. Sonnet in Antigravity is a different route from Claude Code.                     |
| OpenAI    | Codex /status or usage dashboard              | [Plus estimates](https://developers.openai.com/codex/pricing/) vary with context, model and task. Count coordination, reviews and Luna together. Check any longer limits shown. |

Five hours is a scheduling unit. Providers can reset at different times. Never assume a reset at the
next calendar slot. Record remaining short and weekly allowances and the next reset for each provider.
If availability is unknown, begin with a single bounded task and check again after 30 minutes.
Use actual client readings instead of estimating tokens from a dollar price.

- Local planning rule: reserve 20% of each short allowance for review and recovery, 30% for OpenAI
  because it also integrates. Reserve 20% of weekly capacity for unexpected failures.
- With W weekly percentage points left and N planned sessions before that provider's weekly reset,
  target at most max(0, W − 20) / N points per session. For 80 remaining and four sessions, spend at
  most 15 weekly points each. Apply the tighter of the short and weekly budgets. Skip this formula
  for unavailable meters and log the uncertainty.
- Recheck at 00:30, 02:00 and 03:30 and after a large tool result. On reaching the budget, save a handoff,
  stop new requests on that provider and run local tests or independent work. Resume after an observed reset.
  A short reset cannot restore a depleted weekly allowance.
- Reuse the same focused conversation for corrections. Give reviewers the diff, relevant test and contract
  excerpt. Save long build logs outside git and return just failing lines and totals. No full repository rereads.
- After two windows, replace estimates with observed card completion, weekly spend and test duration.
  If fewer than two independent cards passed, split the next large card and add one reserve window.

### Pace within a five-hour window

| Elapsed     | Coordinator                                    | Agents                                                      |
| ----------- | ---------------------------------------------- | ----------------------------------------------------------- |
| 00:00–00:20 | Check state, quotas, scopes and test resources | Read only relevant contracts                                |
| 00:20–01:20 | Check repros and unblock fixtures              | Baseline, red tests, one short report                       |
| 01:20–02:50 | Review first small patch, monitor quotas       | Implement, focused green runs                               |
| 02:50–03:40 | Freeze scope, exchange diffs                   | Independent review, edge cases                              |
| 03:40–04:30 | Integrate, run shared build and native checks  | Fix verified regressions only                               |
| 04:30–05:00 | Record evidence and next dispatch              | Stop model calls early, leave local tests running if needed |

Example for Helsinki: 09:00–14:00, optionally 14:30–19:30 if all required pools have reset or have
sufficient headroom. Start later when needed. A second window is optional. Do not wait out the clock
when a card is complete. Allow one heavy Rust build per target directory and one device test per device.

## 3. First two windows — fixes alongside Android

| Window  | Sonnet                               | Neon                                        | Luna                                                             | Coordinator exit check                                                |
| ------- | ------------------------------------ | ------------------------------------------- | ---------------------------------------------------------------- | --------------------------------------------------------------------- |
| W1      | F1 red, minimal fix, two-device case | F3 reproduce and propagate failures         | F2 tests and implementation, then F4 inventory if budget permits | Three independent diffs with evidence, list incomplete checks         |
| W2      | Finish F1 simulation, review F3      | Review F1/F2, then Android design inventory | Finish F4, collect M0 desktop baseline                           | Native checks, verify exceptions, integrate and decide remaining risk |
| Reserve | Only unresolved correctness issues   | Only failed checks or missing fixture       | Re-run affected measurement                                      | No automatic expansion into backlog                                   |

If W1 closes everything, use W2 for the Android spike and M0. If only one writer is available,
take F1, F3, F2, F4 in that order. Continue mobile design or tooling while waiting for device checks.

### F1 — preserve identity on a whole-folder move

Owner Sonnet. Write scope: sync/core/src/engine/classify.rs and a focused regression under sync/sim/tests/.
Read [sync map](../../../sync/MAP.md), [classifier](../../../sync/core/src/engine/classify.rs) and
[existing simulator example](../../../sync/sim/tests/quota_rename_regression.rs). No wire or database changes.

1. Establish a synced base with A/x.md and A/y.md of identical bytes, no application rename hints.
   Move A to B externally. Compare Z.md control with unchanged siblings A.md, A-old, A-old.md,
   A 2, A (old) and a non-ASCII folder with a space-suffixed sibling. Test files and populated sibling directories.
2. Show that the old classifier stops at a lexicographic neighbor before A/. Assert original IDs and new
   paths, not just equal final text. Include duplicate empty files, unique hashes, an explicit folder record,
   nested paths, a remaining child and two ambiguous destinations. Never invent a move for ambiguity.
3. Count the exact directory separately and scan from the slash-terminated prefix for both live and missing
   collections. Keep hint precedence and single-file fallback. Avoid matching A2 or A-old as descendants.
4. Two simulated devices: A moves the folder offline, B edits one old file. Run both reconnection orders
   and a second no-op cycle. Assert convergence, preservation of both edits wherever the conflict policy
   requires it, no unexplained tombstones and no repeated move. Record the seed and expected conflict outcome.
5. Run the new simulator target, existing rename regressions, core tests and the relevant native vault sync
   scenario. If the classifier passes but the simulation fails, keep the failing test and investigate before closure.

Suggested new test target and commands:

```sh
cargo test --locked --manifest-path sync/Cargo.toml -p amby-sync-sim --test folder_move_siblings
cargo test --locked --manifest-path sync/Cargo.toml -p amby-sync-sim --test quota_rename_regression
cargo test --locked --manifest-path sync/Cargo.toml -p amby-sync-core
```

### F2 — merge watcher events in expected linear time

Owner Luna. Write scope: [watcher.rs](../../../src-tauri/src/watcher.rs) and its local tests.

- Pin first-seen order, latest kind, independent generations for the same path, nested batches,
  unmatched end, empty input, outside-batch delivery and a new batch after release.
- Compare output against the old algorithm on small deterministic mixed sequences. Use a vector and a
  position map keyed by path and generation. Preserve the existing ordering between concurrent batches.
  Moving work outside the mutex requires a separate ordering proof. Keep it inside for the minimal fix.
- Measure 1k and 10k unique events plus a duplicate-heavy case on the same machine and profile. Report
  medians over five warm runs and output equality. Avoid hard timing assertions on shared CI runners.
- Pass the watcher Rust tests, frontend watcher reconciliation test, tree reveal and native file-event smoke.
  Confirm the actual native scenario exercises batched events. Add a focused case if the existing smoke misses it.

### F3 — surface failed reciprocal relation reads

Owner Neon. Write scope: [query.rs](../../../crates/amby-core/src/database/query.rs) and
[query_test.rs](../../../crates/amby-core/src/database/query_test.rs). Read [database map](../../../crates/amby-core/src/database/MAP.md)
and [notice rules](../../notices.md). Escalate an IPC contract change to the coordinator.

- Build a disposable two-way relation fixture. Pin successful reciprocal ordering, filtering missing targets,
  no relation, a valid one-way property without inverse ID and an empty result page.
- Cause a deterministic projection failure after setup, for example an unavailable edge table. Assert the
  query fails instead of reporting an empty or partial relation. Cover malformed row values separately.
- Propagate statement preparation, query, iteration and decoding failures through the existing query error
  path. Decide handling of malformed configuration from the format contract. Keep optional absence valid.
- Verify one localized notice, no raw SQL, no mutation of durable files and successful reload after projection
  recovery. Do not combine with COUNT caching, relation batching or the typed-error migration.

### F4 — reconcile dependency exceptions

Owner Luna collects evidence. Coordinator edits [advisory policy](../../security-advisories.md) and
[audit script](../../../scripts/audit-rust.sh) after review. Baseline: 18 exceptions, review due 2026-11-24.
Documentation names Tauri 2.11.5 and Specta rc.22 while the audited lock had 2.12.5 and rc.28.

- Follow the policy review procedure. Compare current lockfiles, all-target reverse dependency trees,
  the unfiltered advisory output and the existing filtered gate. Check the separate sync workspace too.
- For each ID record presence, dependency chain, affected targets, decision, owner and next review date.
  Remove obsolete exceptions only with evidence. Check the five unic entries first. No broad suppressions.
- Run npm run audit:npm, npm run audit:rust and the applicable sync advisory check. Preserve a new finding
  as a separate task. An offline advisory database or failed fetch leaves the review incomplete.
- Keep dependency upgrades separate. Record the Mermaid 11/12 dependency paths and npm override rationale
  for B9. Do not force major versions or edit lockfiles merely to make the gate green.

## 4. Historical Android schedule and parallel audit work

[Mobile roadmap sections 4–5 and 9–10](../../road/mobile.md) own product scope, signed delivery and design decisions.
This schedule estimates engineering effort, including the audit work. It makes no release commitment.
The coordinator should first check whether the owner has since answered the five mobile questions.
Record editing gesture, quick capture destination, database scope, vault location and attachment policy.
Do not invent defaults that affect storage or sync. Follow the mockup approval point before shell implementation.

| Window  | Sonnet                                                            | Neon                                                          | Luna                                        | Required output                                                  |
| ------- | ----------------------------------------------------------------- | ------------------------------------------------------------- | ------------------------------------------- | ---------------------------------------------------------------- |
| W3–W4   | A2 isolated Rust Android build spike, report desktop dependencies | Screen map, light and dark mockups, clickable phone prototype | M0 baseline and device tooling inventory    | A2 feasibility report, revised estimate, design for owner review |
| W5–W7   | A2 platform guards and emulator launch                            | A1 navigation and screens after approval                      | M1 JS experiment and source-mode checks     | Mobile route boots, desktop capabilities remain available        |
| W8–W10  | A3 private vault fixtures and commands                            | A1 touch editing, keyboard and navigation                     | M2 Lucide then M3 emoji                     | Narrow browser flow and local device vault smoke                 |
| W11–W12 | A3 reopen, foreground rescan and recovery                         | A1 states, accessibility and offline UX                       | M4 memory and startup comparison            | Offline edit persists through relaunch, mobile shell integrated  |
| W13–W15 | A4 sync and interrupted-write scenarios first                     | Conflict, connection and disconnect screens                   | Device scenario harness and workload replay | Two-device convergence and restart evidence                      |
| W16–W17 | A4 recovery fixes and native review                               | Mobile regressions and screenshots                            | M5 comparison, desktop regression pass      | Real phone acceptance, open risks listed                         |
| W18     | Distribution prerequisites and update flow                        | Final user scenarios                                          | Reproducible build evidence                 | A5 readiness report, release actions separately authorized       |

Windows are planning slots. Do not start A3 until the A2 spike proves the required core builds, or A4
until A3 works. While design is pending, continue A2, benchmarks and fixtures. If Android targets are
unavailable, record the missing toolchain, continue browser work and leave native acceptance open.
Use Gemini 4 Neon Medium for ordinary work if agy models lists gemini-4-neon-medium. Use higher effort
only for a specific unresolved issue. Use Luna low for inventories and medium for code and regression tests.
Keep Sonnet on one data-sensitive task at a time. Separate M1 and A2 changes to shared Vite settings.

### Product acceptance at each handoff

- **A1** — prototype approved, one-handed navigation and editable note on a narrow viewport, keyboard,
  back action, themes, empty/loading/error states and unsupported desktop actions gated. Capture screenshots.
- **A2** — build amby-core and sync for aarch64-linux-android. Record blockers before integrating the
  spike. Verify boot in emulator and phone, plus desktop build. Keep desktop-only hooks out of Android.
- **A3** — disposable private vault, existing storage boundary, create/open/edit offline, restart and
  foreground rescan. Test external changes while dirty. Shared-folder access remains a separate experiment.
- **A4** — use the existing Rust engine. Test termination during autosave, download, apply and outgoing
  commit before implementation. Verify recovery, no double apply, offline edits in both directions, F1
  rename scenario, conflict preservation, protected key storage and disconnect without file deletion.
  No background sync in this scope.
- **A5** — verify install/update on disposable data and document the proposed signing and delivery steps.
  Owner's phone evidence is required for product acceptance. Keep secrets outside the repository.
  Do not publish, install on a personal device or sign a release merely because this window was reached.

### Forecast and reset contingencies

- Audit fixes alone: 1–2 windows (5–10 elapsed hours), up to 3 with rework. Mobile performance work:
  3–5 windows of distributed effort already included in W3–W17. If executed separately, the two queues
  total 4–7 windows, excluding the full Android product and deferred backlog.
- Working Android scenario including fixes: 18 windows (90 scheduled hours) assuming available tools,
  prompt design decisions and an accessible phone. Reserve six windows for toolchain, WebView, lifecycle
  and sync issues. Plan for 18–24 windows, or 90–120 scheduled hours. One window each working day gives
  18–24 working days. Two windows each active day gives 9–12 days only if weekly allowances permit.
- Sustainable starting cadence: five primary sessions and up to two extra sessions per week.
  At 5–7 sessions per week, allow about 3–5 weeks. Delayed approval, device access and provider outages
  add calendar time. Reforecast after W2, the A2 spike and the first on-device restart test.
- These are elapsed team windows. Three workers can overlap. Do not sum their hours, assume five hours
  of continuous generation or count API credits as part of the subscription. No exact quota fit is promised.

## 5. Performance cards for W3–W17

### M0 — reproducible baseline, Luna

Use [frontend map](../../../src/MAP.md), [tooling map](../../../scripts/MAP.md) and [tests map](../../../tests/MAP.md).
Own the measurement script and fixtures only. Build with npm run build -- --manifest. Traverse only static
imports from index.html, deduplicate filenames and sum file bytes. Report dynamic chunks and CSS separately.
Audit reference: 58 static JS files, 4,396,988 bytes. Automatic splitting gave 3,764,992 bytes, down 14.4%.
This says nothing about elapsed startup until measured. Keep the two build outputs separate and disposable.

Measure the same revision, build profile, vault and device across variants. Record OS, WebView, hardware,
power state, cache procedure and enabled features. Distinguish process restart from a warm reopen.
Use at least five runs per variant for a screening median. For a release comparison collect 20 or more
runs for p95 and retain raw samples locally. Record launch to usable shell, first editable note,
first Source switch, picker open, typing latency, memory after closing tabs and installed size.
Run desktop and Android separately. Browser results do not establish native performance.

### M1 — startup imports and CodeMirror, Luna with Sonnet review

Compare [Vite rules](../../../vite.config.ts) against automatic splitting, then narrow only the rules with a
measured benefit. Trace imports through plugin contributions and editor helpers before moving them.
Check whether @codemirror/view leaves the static graph when Source is unused. Exercise initial Source,
Live Preview, switching back, selection restoration, undo, plugin activation and offline startup.
Keep the same editor instances where required. Verify no module initialization failures.
Measure the cost shifted to first use. Revert the candidate if it only moves an unacceptable delay to typing.

### M2 — Lucide catalog, Luna or Neon if A1 is free

Scope: [icon values](../../../src/components/workspace/icon-values.ts), picker and their tests. Preserve synchronous
recognition of saved IconValue names and colors, malformed-input fallback and offline rendering. Separate
search metadata from component lookup. Try generated name data or grouped lazy imports. Measure before
choosing. Cover cold tree with custom icons, tabs, favorites, picker search, imported unknown values and
sync round-trip. No persisted value migration and no one-request-per-icon waterfall.

### M3 — emoji and language loading, Luna

Measure the [emoji resolver](../../../src/lib/emoji/emoji-resolver.ts), manifest and idle warmup separately from
packaged assets. Audit reference: roughly 35 MiB of local emoji assets and 242 kB resolver JS.
Compare compact manifest and delayed search data. Check skin tones, joined sequences, fallback, theme,
offline restart and first picker open. Change [locale loading](../../../src/locales/resources.ts) only if useful.
Test Russian fallback, English and one lazy language before and after restart, with no untranslated flash.
Do not remove offline assets for a smaller JS measurement.

### M4–M5 — device comparison and regression policy, Luna and coordinator

Compare each change independently and together. Re-run first-use tests on desktop and a phone.
Track a provisional 3.2 MB static JS target as a diagnostic, never as the sole pass condition.
Flag a median regression over 10% for a repeat on the same device. Do not convert noisy timings into
CI failures without a stable baseline. Record retained changes, rejected experiments and reasons.
Only add a deterministic size check after agreeing on a baseline. No release blocker based on a single sample.

## 6. Backlog with activation criteria

Take one card when a measurement, incident or adjacent planned change justifies it.
The coordinator selects an owner and sets an estimate after reproducing the need.
The current priorities above supersede these original activation criteria.

| ID and owner                     | Start when                                                 | Work and completion evidence                                                                                                                                                                                                                   |
| -------------------------------- | ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| B1 Sonnet, index memory          | Cold import exceeds the device memory budget               | Profile index/sync.rs at 10k, 50k, 100k. Separate compact ID resolution and bounded body batches. Compare peak RSS, duplicate IDs, unreadable files, ordering and index equivalence.                                                           |
| B2 Luna, scoped index            | Many changed paths cause high query count                  | Instrument index/sync_paths.rs. Collapse covered descendants, batch lookups and measure a full-scan threshold. Check moved, missing, skipped and symlink paths against full sync.                                                              |
| B3 Neon, database                | Page or rebuild timings regress                            | Instrument projection rebuild reasons. Compare first and later pages, filters, wide rows and relations. Try versioned COUNT reuse, selected columns and batched edges separately. Preserve totals, cursors, formula dependencies and ordering. |
| B4 Sonnet, editor                | Large note open/save stalls                                | Compare 1k and 10k blocks with and without footnotes. Measure compatibility admission, serialization and word counting. Cache only with invalidation. Preserve byte-identical unchanged blocks, BOM, line endings and Source fallback.         |
| B5 Luna, tree                    | Render profiles show repeated subtree walks                | Compare tooltip-on-demand and counts per tree revision. Verify rename, move, trash and nested counts. Check virtualized scrolling at 10k and 100k.                                                                                             |
| B6 Sonnet, sync costs            | No-op pass or bulk move is slow                            | Count walks, metadata reads, hashes and candidate comparisons. Test indexed candidates and safe snapshot reuse against lost watcher events, recovery and simultaneous edits. Keep full reconciliation when uncertain.                          |
| B7 Neon, typed errors            | Changing a database mutation family                        | Replace English text matching incrementally with domain errors and explicit FailureReason mapping. Keep legacy adapter and localized notice contract. Assert codes survive wording changes.                                                    |
| B8 Sonnet, large modules         | A change crosses several unrelated responsibilities        | Extract one tested boundary from package_manager, projection, mutations or history. Keep facade and public interfaces. Separate mechanical moves from behavioral changes.                                                                      |
| B9 Luna, dependencies            | Upstream compatible release or measured bundle duplication | Review Mermaid 11/12, Excalidraw, npm overrides, Specta pair, Knip exclusions and shared editor instances. Compare lockfiles, JS graph, bindings and plugin smoke. No forced major override.                                                   |
| B10 Neon, browser and extensions | Browser/native drift or new feature coupling               | Add shared storage contract scenarios, bound browser graph reads and test extension import boundaries. Keep the limited adapter and existing public SDK.                                                                                       |

Benchmark reference: npm run db:benchmark -- --size 10000 measured 2.53 s local indexing,
12.94 s projection rebuild, 12.58 ms first 100 rows and 124.34 ms for three searches in a Rust test
profile. Compare like profiles. Repeat at 50k and 100k only for active performance work.
A multi-user sync server load test belongs to a separate hosting decision.

## 7. Integration and handoff

Run commands from the repository root in the integrated checkout. Check actual test names at the selected
revision. Zero matched tests are a failed selection. Agree on a single owner of native runs and generated files.

| Scope            | Checks                                                                                                                                                                                                 |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| F1               | Section 3 tests, npm run sync:lint, npm run test:native:sync-vault on disposable infrastructure, relevant sync UI tests                                                                                |
| F2               | cargo test --locked -p amby-notes watcher, npx vitest run src/components/workspace/watcher-tree-reconciliation.test.ts, npm run test:browser -- tests/e2e/tree-reveal.spec.ts, native watcher scenario |
| F3               | cargo test --locked -p amby-core database::query, relation and projection cases, focused database UI and native storage checks                                                                         |
| F4               | Audit commands and dated decisions from section 3, diff policy against script                                                                                                                          |
| M0–M5            | npm run build, npm run typecheck, npm run lint, focused Vitest, npm run test:browser -- tests/e2e/source-mode.spec.ts tests/e2e/emoji-icons.spec.ts, phone scenarios                                   |
| Integrated batch | Format touched files, npm run build, applicable focused tests, strict Clippy for backend-heavy work, npm run docs:check for maps and ownership changes                                                 |

For desktop Rust changes use npm run rust:fmt and npm run rust:clippy as applicable. For IPC changes
regenerate via npm run rust:test and check bindings. Run native builds for Tauri configuration, packaging,
permissions, plugins or IPC changes. Report unavailable checks and their impact. Use npm run verify only
at the authorized release gate. Never mark a skipped device scenario as passed.

### Append one handoff per completed or interrupted window

Keep the durable summary in this file under the status table when implementation begins. Use an existing
task board only if the owner has selected one. Keep machine-specific evidence and account details local.

```text
Window / date / base SHA / integrated revision or uncommitted paths:
Done IDs and reviewer / in review / blocked / untouched:
Actual model per lane and remaining work:
Repro before → evidence after / exact tests and nonzero counts:
Build, lint, device and advisory status / skipped checks and reasons:
Measured deltas and conditions / unresolved data risks:
Next window first card, assigned paths, prerequisites, first command:
Revised remaining window range and reason:
```

A card closes after the expected behavior, regression evidence, independent review and required checks
are recorded. If a quota ends mid-patch, retain the diff, mark the last known passing state and resume
with a focused rerun before another writer takes over. Never discard an owner's changes to recover a slot.
