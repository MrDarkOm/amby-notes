# Amby 0.1.10 — December 3, 2026

Amby 0.1.10 makes the `amby` command line pleasant for people as well as agents, adds a ready Task board that people and agents share, and brings a long list of database, undo and Windows fixes.

## ✨ Highlights

- **A friendlier command line.** Every command has its own help in English and Russian, mistakes name the option at fault and suggest the right one, tables line up in the terminal, and shells complete commands and options.
- **Read, edit and restore notes from the terminal.** A Markdown viewer with search, editing in your own editor, surgical fragment edits, outlines, sections and note history with restore.
- **A ready Task board.** New → Database can start from a Task board with statuses, assignees, labels, dependencies, a board and a table view and a task template, for people and agents alike.
- **Agents work by names.** Databases, rows, properties and options are named instead of referenced by ID, a guarded change lets only one agent take a task, and "Copy instructions for an agent" gives a project the exact commands for a database.
- **Undo that knows what you did.** Undo after adding a card removes that card, and `Ctrl+Z` outside text fields undoes recent moves, renames, restores and deletions.

## ⌨️ Command line

### Help and everyday use

- `amby --help` is a compact overview, and `amby <command> --help` or `amby help <command>` explains one command with its options and examples. The CLI follows the language chosen in Amby or in Windows.
- Usage errors say which option or argument is wrong and offer the closest match; options accept both `--option value` and `--option=value`.
- In a terminal, database rows, properties, note info, search results, `doctor` and history line up in columns; redirected output keeps its exact tab-separated format for scripts.
- `amby completions` prints completion scripts for PowerShell, bash, zsh and fish.
- `amby vault current` prints the vault path, and `amby doctor` checks the vault, the connection to the open Amby, the modules and the index.

### Reading and editing notes

- `amby view` opens a note, a Markdown file or piped text in a full-screen viewer with search, a position bar and keys that also work on a Russian layout. `--props` shows properties, `--plain` prints the formatted note, and `--mouse` turns on wheel scrolling.
- `amby edit` opens a note in your editor and saves it safely: properties and encoding are kept, an unchanged note is not rewritten, and a concurrent change is refused.
- `amby outline`, `amby section` and `amby patch` list headings, print one section and replace exact fragments without sending the whole note.
- `amby history list`, `show` and `restore` browse saved versions and restore one, keeping a copy of the current text first.

### Databases

- `amby db` lists, shows, filters and sorts rows, creates rows, databases and views, sets and links values with guards, deletes rows to the trash and reads long text from a file. Every change supports `--dry-run`.

## 🗃 Databases

- **Task board:** Status (To Do, In Progress, Review, Done), Assignee, Labels, Depends on / Blocks and Session, a Board view grouped by Status, a Table view and a task template, named in your language.
- A Status is never empty: a page without one shows the default option, so a board has exactly its columns.
- Every "add a page" button, including a board column's "+", starts from the default template.
- Side and center peek were redesigned: the peek shows the full note header, its width can be dragged, and the side panels follow the peeked note. Rows can also open as a full page or in a new tab.
- Sorting by Select or Status follows the order of the options, option names match in any case, and a wrong option is refused with the list of valid ones.
- A value a property cannot read is no longer mistaken for an empty cell, and a new row keeps every value it was given.
- Number cells accept pasted digit groups such as `1 000` and `1,000.5`.

## 🗂 Interface

- Middle-click opens files, favorites, search results, links, tags and graph nodes in a new tab.
- Names sort numbers naturally, then Latin before Cyrillic, in the file tree, folder view and tags.
- Focus rings appear only while navigating with `Tab`, and closing a dialog returns focus to where you were.
- A folder opened in a tab sits on the same panel as a note, and the file tree keeps its scroll position when folders open and close.

## 🛠 Fixes

- Switching vaults releases the previous vault, so the command line no longer reports it as busy.
- Print is removed, and `Ctrl+P` reliably opens Quick Open on Windows. Shortcuts and Redo (`Ctrl+Y`) work on any keyboard layout.
- Saving on Windows retries when another program briefly holds a file.
- Deleting an open note no longer asks about unsaved changes that are already saved.
- Several agents can work in one vault: a command waits briefly for the one before it instead of failing.
- Sharper rendering on high-DPI screens, and the settings window comes back in front when Amby is restored.

## For developers

- CLI contract and IPC: `docs/cli.md`, `docs/cli-ipc.md`. Local IPC adds read-only `status` and `restoreVersion` and the mutations `setDatabaseCells`, `createDatabaseRowWith` and `createDatabaseView`; `--json` stays at `schemaVersion: 1` with the same exit codes.
- MCP: `set_database_value`, `set_database_relation` and `query_database` take names; `create_database` accepts `kind: "taskBoard"`, with the new `create_database_view`. Paging `query_database` past the first page works.
- New refusal codes `unreadableValue`, `statusRequired` and `unknownOption`. `AMBY_LOCK_WAIT_MS` sets how long a command waits for a busy vault, and `AMBY_LANG` chooses the CLI language.
- The native contract covers `doctor`, `history restore` and `db delete` while the desktop holds the vault.
- `pin-project-lite` is updated from the yanked 0.2.17 to 0.2.19 in the app and the sync server.
