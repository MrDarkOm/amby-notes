# Amby — Next version

## What's new

- **Sync:** custom icons and favorites now sync between devices. They move from the device-only session file into `.amby/icons.jsonl` and `.amby/favorites.jsonl` once, with a backup; older Amby versions no longer see them in a vault opened by this version.
- **Folders:** rename a folder right from its title on the folder page.

## Fixes

- **Indexing:** Amby checks up to 512 changed paths in one database query and skips repeated folder scans when a parent already covers the change. It also checks for a busy database before adding missing IDs during a rebuild.
- **History:** a missing snapshot file keeps its history entry and no longer blocks automatic cleanup for other notes.
- **Sync:** moving a folder now includes all its contents even when a sibling such as `A-old` sorts between `A` and `A/`.
- **File changes:** large sync batches merge repeated notifications by path and vault generation while preserving their original order.
- **Databases:** if Amby cannot read reciprocal links, it shows a retry option instead of an incomplete result.
- **Large vaults:** an ID missing near the end of a new index build no longer forces Amby to repeat the whole scan when the remaining notes fit in memory and the text lock is free.
- **Search:** Quick Open, note links and tags keep only the best matches while typing. The file tree checks whether a name needs a tooltip when you hover over it.
- **Live Preview:** opening a large note can reuse the parsed document from its compatibility check. Each editor receives its own copy, and changing the text invalidates the match.
- **Large vaults:** reopening an unchanged vault skips redundant index writes and file checks. For 100,000 generated notes, the median index refresh fell from 737 to 391 ms and tree construction from 660 to 343 ms.
- **Databases:** scrolling to the next page of a database view reuses the row count from the first page instead of counting every matching row again, and two-way relations load with one query per page instead of one per relation property.
- **Sync:** a sync cycle that has nothing to download lists the vault once instead of twice, which halves the file checks of idle cycles on large vaults. Files are still read and hashed again before each upload.
- **Databases:** rebuilding a database's search projection is about 40% faster for databases with many properties (60 properties and 10,000 rows: 64 → 37 seconds). Amby uses a larger SQLite page cache only while rebuilding, reuses its insert statements, and prepares formulas and rollups once per database instead of once per note (about 35% less time in that step); the rebuilt data is identical.
- **Word count:** the bottom bar counts words in a single pass over the note and skips the work while the bar is hidden. A 6.7 MB note took 16 ms instead of 58 ms.
- **History:** automatic cleanup after a batch of link updates now publishes all removals together. With 100 notes at their version limit, saving versions and pruning old ones took two history manifest writes instead of 101.
- **Properties:** the "old version of Amby" card in a note's notices goes away by itself after the automatic check and can be dismissed with "Got it"; notes that need a choice stay visible. Failed checks are now logged.
- **Block menu:** only one submenu is open at a time; opening "Turn into", "Align", "Caption and alt text" or the callout emoji closes the one that was open.
- **Block menu:** submenus now get the same blurred glass as the menu itself instead of plain transparency (most visible on Windows).
- **Tabs:** an open folder tab follows its folder when the folder is renamed, and a tab whose folder is gone says so instead of showing an empty page.
- **Large vaults:** opening a vault with more than 32,766 notes no longer fails while Amby refreshes its search index.
- **Large vaults:** Amby checks notes for database membership in parallel. In three runs with 100,000 generated notes, median time to reopen the vault fell from 4.4 to 3.2 seconds.
- **Large vaults:** rebuilding an empty search index reads one note at a time when no new IDs are needed. Peak memory during a cold open of 50,000 generated notes fell from 324 MB to 141 MB.
- **Large vaults:** building the search index writes each link's target once instead of clearing and rewriting every link. In a generated 10,000-note vault the index refresh took 1.8 seconds instead of 2.2.
- **Large vaults:** when many notes change at once — a sync download, a folder move or edits from another app — Amby refreshes its index without rescanning every link for each note. In a generated 10,000-note vault, applying 2,000 changed notes fell from 32 seconds to 2.4.
- **Large vaults:** in a generated 100,000-note test the Links filter fell from about 26 seconds for ten key presses to 22 ms.
- **Large vaults:** the file tree is built about three times faster, because Amby reads each entry's type once instead of at every comparison while sorting (50,000 notes: 0.7 → 0.2 seconds).
- **Folder renames:** when renaming or moving a folder updates links in many notes, Amby now saves all their previous versions with one history update instead of rewriting the version list once per note. In a generated 10,000-note vault, renaming a folder and back fell from 110 seconds to 30.
- **Large notes:** long notes open and save much faster. Amby no longer splits the whole note into lines again for every table, and writing Markdown no longer copies everything written so far after each block. In tests a 390 KB note parsed in 0.12 seconds instead of 1.2, checking an unchanged note before saving took 31 ms instead of 0.77 seconds, and the compatibility check of a 640 KB note took 0.6 seconds instead of 1.8–3.3.
- **Sync:** a temporary file left by a command-line rename that changes only letter case is no longer uploaded as a separate file.

## For developers

- **Package manager:** the 5,200-line backend file is split into focused files (manifest, verification, installation, publication, versions, GitHub, community) with no change in behaviour. The database projection (2,200 lines) is split the same way into rebuild, incremental, inputs, publication, insert, keys and diagnostics.
- **Import boundaries:** lint now fails when app code imports native file access or generated bindings outside the storage layer, when `src/lib` imports UI components, or when the plugin API imports app internals. Today's exceptions are listed in `eslint.config.js`.
- **Dependency checks:** removed 15 obsolete Rust advisory exceptions. The three remaining exceptions have a review date.
- **Native tests:** the storage check waits for a real batched watcher notification. Sync checks observe uploads and verify the peer's file contents.
- **CI pins:** release and audit workflows take the Node version from `.nvmrc`, and the sync simulation gates build with `--locked`.
- **Sync measurement:** a simulation test pins how many times one sync cycle lists the vault and reads files (idle, local edit, remote edit, folder move), as the baseline for skipping the second listing on idle cycles.
- **Database benchmark:** `npm run db:benchmark -- --properties 60` adds a wide 60-property fixture, and the report now includes page payload size and next-page timing.
- **Scale benchmark:** `npm run scale:benchmark` builds deterministic vaults of 1,000 to 100,000 notes under `target/scale/` and times opening, indexing, point updates, folder renames, search, tree and database queries, with peak memory and CPU per phase. Skipped frontend benchmarks cover the tree, Links panel, Quick Open, link suggestions and large notes.
