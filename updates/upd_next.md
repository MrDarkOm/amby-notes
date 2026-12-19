# Amby — Next version

## What's new

- **Sync:** custom icons and favorites now sync between devices. They move from the device-only session file into `.amby/icons.jsonl` and `.amby/favorites.jsonl` once, with a backup; older Amby versions no longer see them in a vault opened by this version.
- **Folders:** rename a folder right from its title on the folder page.

## Fixes

- **Properties:** the "old version of Amby" card in a note's notices goes away by itself after the automatic check and can be dismissed with "Got it"; notes that need a choice stay visible. Failed checks are now logged.
- **Block menu:** only one submenu is open at a time; opening "Turn into", "Align", "Caption and alt text" or the callout emoji closes the one that was open.
- **Block menu:** submenus now get the same blurred glass as the menu itself instead of plain transparency (most visible on Windows).
- **Tabs:** an open folder tab follows its folder when the folder is renamed, and a tab whose folder is gone says so instead of showing an empty page.
- **Large vaults:** opening a vault with more than 32,766 notes no longer fails while Amby refreshes its search index.
- **Large vaults:** building the search index writes each link's target once instead of clearing and rewriting every link. In a generated 10,000-note vault the index refresh took 1.8 seconds instead of 2.2.
- **Large vaults:** when many notes change at once — a sync download, a folder move or edits from another app — Amby refreshes its index without rescanning every link for each note. In a generated 10,000-note vault, applying 2,000 changed notes fell from 32 seconds to 2.4.
- **Large vaults:** filtering the Links panel, Quick Open and `[[` link suggestions no longer goes through the whole vault on every key press. In a generated 100,000-note test the Links filter fell from about 26 seconds for ten key presses to 22 ms.
- **Large vaults:** the file tree is built about three times faster, because Amby reads each entry's type once instead of at every comparison while sorting (50,000 notes: 0.7 → 0.2 seconds).
- **Folder renames:** when renaming or moving a folder updates links in many notes, Amby now saves all their previous versions with one history update instead of rewriting the version list once per note. In a generated 10,000-note vault, renaming a folder and back fell from 110 seconds to 30.
- **Large notes:** long notes open and save much faster. Amby no longer splits the whole note into lines again for every table, and writing Markdown no longer copies everything written so far after each block. In tests a 390 KB note parsed in 0.12 seconds instead of 1.2, checking an unchanged note before saving took 31 ms instead of 0.77 seconds, and the compatibility check of a 640 KB note took 0.6 seconds instead of 1.8–3.3.
- **Sync:** a temporary file left by a command-line rename that changes only letter case is no longer uploaded as a separate file.

## For developers

- **CI pins:** release and audit workflows take the Node version from `.nvmrc`, and the sync simulation gates build with `--locked`.
- **Scale benchmark:** `npm run scale:benchmark` builds deterministic vaults of 1,000 to 100,000 notes under `target/scale/` and times opening, indexing, point updates, folder renames, search, tree and database queries, with peak memory and CPU per phase. Skipped frontend benchmarks cover the tree, Links panel, Quick Open, link suggestions and large notes.
