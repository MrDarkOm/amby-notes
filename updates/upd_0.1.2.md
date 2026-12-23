# Amby 0.1.2 — September 11, 2026

A fix release for the file tree, new notes and unsaved edits, with faster file operations on large vaults.

## ✨ Highlights

- **Nested folders stay in place.** Folders inside container notes no longer jump to the vault root after you create or move files.
- **New notes are ready to name.** A new note gets a free name ("Untitled", "Untitled 1", …) and opens straight into rename with the name selected.
- **Last edits are not lost.** The latest change in Source and Canvas is marked unsaved at once and is saved before closing, switching modes or switching vaults.
- **Faster on large vaults.** Moving, creating and renaming files no longer rescans the whole vault, and the tree updates only the branches that changed.

## 🗂 File tree

- Double-click a note, canvas or folder to rename it.
- Folders always sort first on each level; notes and notes with attachments sort together by name or date.
- Select several items to move them with one drag or move them all to the trash from the context menu.
- A faint icon at the end of each row shows its type; click the file icon to add the note to Favorites or remove it.
- The rename field no longer shifts the item's name, and plain note icons line up with expandable items.
- A moved file appears in its new place without the tree reloading, and a new note appears without empty placeholder folders.

## ✏️ Editor

- Unknown canvas fields, including plugin data, are kept when you edit the canvas.
- Quick switcher shows each note's relative path and searches the whole vault, so notes with the same name can be told apart.

## 🗂 Interface

- The emoji picker works again: search, category tabs at the bottom, the grid, scrolling and the skin-tone button.
- Side panel widths and the window size are restored on the next launch.
- Unpinned side panels open over the content together with the dock, and open again when you hover the edge after hiding them.
- On Windows, clicks on note rows work and the title bar no longer shows a line under the window buttons.

## 🛠 Fixes

- A newly created empty note is no longer reported as an external change that interrupts renaming.
- Recovery drafts belong to their vault, an old cleanup can no longer delete a newer draft, and a recovery failure no longer hides that the note still needs saving.
- Recovery drafts are no longer written on every keystroke.
- Reopening a panel no longer leaves duplicate event listeners behind.
- The manual update check works in development builds; automatic install still does not run there.

## For developers

- File moves, renames and vault switches go through one shared gate, and file and link work no longer holds the SQLite lock; graph, canvas, table and block-handle rendering do less work per frame.
- A step-by-step performance plan with data-safety checks was added.
