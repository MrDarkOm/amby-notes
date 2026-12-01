# Amby — Next version

## New

- **Agents name things instead of IDs.** `set_database_value` takes the names of a database, row, property and option, plain values, and `expectedValue`, so only one agent can take a task.
- **Agents read rows by names.** `query_database` filters (`where`) and orders (`sort`) by property names, shows values as a person reads them, and gives every row a short handle.

- **`amby db`: short commands for any database.** `list`, `show`, `rows` (filters, order, up to 1000 rows), `new` (the row and all its values in one file, a template, a refusal of a title that already exists), `set` (guarded by `--if` or by the value it just read) and `link`, with `--dry-run`. A refusal says what to choose from, in English and Russian.
- **A ready Task board.** New → Database now asks what to start from: Empty or Task board. The board has Status (To Do, In Progress, Review, Done), Assignee, Labels, Depends on / Blocks, Session, a Board view grouped by Status, a Table view and a task template, made in one write and named in your language. Agents get the same over MCP (`create_database` with `kind: "taskBoard"`, and the new `create_database_view`) and in the terminal (`amby db create`, `amby db view add`). Options added over MCP now get distinct colors.

- **"Copy instructions for an agent".** The "⋯" menu of a database copies a short guide (under 40 lines, to paste into a project's `AGENTS.md`) with the exact commands for this database: list work, take a task, record progress, hand it over for review, and what to do on each error. `amby db guide DATABASE` prints the same text. On a task board the guide binds a taken task to the agent that took it, so an agent whose take was refused cannot add to or hand over another agent's task. A refusal in the terminal now ends its first line with the stable code, for example `[valueChanged]`. The guide uses new `amby db cat` and `amby db append` (a task is named by its handle, so a note of the same title elsewhere is never touched). It never changes the vault.

## Fixed

- **Databases longer than one page can be read over MCP.** The second page of `query_database` always answered `staleCursor`.
- **Sorting by Select or Status follows the order of the options**, in the app and over MCP, instead of an order nobody chose.
- **A wrong option is never written.** MCP, `amby prop set` and the AI panel refuse an option a database property does not have and list the ones it has. `in progress` is stored as `In Progress`.
- **Option names match in any case in every script.** `готово` in a note is now the option `Готово`, not an unknown value. Files are not changed.
- **Several agents can work in one vault.** A command waits up to 10 seconds for the one before it instead of failing at once, parallel `amby append` calls all arrive, and a busy vault is no longer reported as a vault to select in Amby.
- `amby prop set` works on database rows in a vault the app has not opened yet.
- **A new database row keeps every value it was given.** A value that could not be written was dropped without a word, and a property that had been renamed got its default or template value under the new name instead of the key its values are stored in.

- **A stored value a property cannot read is no longer taken for an empty cell.** A list in a Status or `three` in a Number was overwritten by a plain `set` and matched `expectedValue: null`; now it is refused with its raw value shown (`unreadableValue`, `valueChanged`), and `rows` shows it as written.

- **The "+" of a board column starts from the database's default template.** A card added there lost the template body, which mattered most in a narrow window where the toolbar New is hidden. The column's own value still wins (also in a "No value" column), and the same holds for the "+" of a board embedded in a note.
- **The task template's checklist item has text.** It was an empty `- [ ]`, which the editor showed as a bullet with a literal "[ ]". It now reads "What must be true when this is done" ("Что должно быть готово"), a real checkbox. A new label `item:criterion` names it; a caller that does not send it gets the English text.
- **Every "add a page" button starts from the default template.** The table's, the list's, the gallery's and an ungrouped board's, as well as the board column's. A database without a template still makes an empty page.
- **The New database dialog says it asks for a kind and a name.**

- **Undo after adding a card removes that card.** Pressing Undo after adding a page (a board column's "+", New, a table, list or gallery) now takes that page back (to the trash or the archive, as you set), instead of undoing an older move. If the page was edited, renamed, moved, deleted, linked from another row or has unsaved edits, Undo leaves it alone and says why; Redo puts the same page back.
- **The last item of the New menu says "Empty page"** (it was "Create new template").
- **Dismissing a dialog (Esc, the X, Cancel, a click outside) returns focus to where you were**, in the new-database and new-card dialogs and others. A dialog that closes because its action succeeded never puts the focus back on the control that opened it.
- **A Status is never empty.** A page without a status shows as the database's default option (To Do on a task board), so a board has exactly its columns, with no empty "No value" column. Your files are not changed for this; nobody (a person, the command line, an agent) can clear a Status any more, and a refused attempt says which option is the default.
- **Switching vaults releases the previous vault's lock.** Opening another vault in Amby no longer leaves the previous vault locked (`[vaultBusy]`) for the command line until Amby exits.
- **Print is removed and Ctrl+P opens Quick Open reliably on Windows.** Removed note PDF print export, recovery-code printing, and print webview permissions; disabled Edge WebView2's built-in browser accelerator keys on Windows so `Ctrl+P` never opens the browser print dialog.
- **Shortcuts and Redo (`Ctrl+Y`) work across keyboard layouts.** Letter shortcuts (`Ctrl+P`, `Ctrl+Z`, `Ctrl+Y`, etc.) now match by physical key on non-Latin keyboard layouts as well, and database Redo uses the shared shortcut matcher.
- **More resilient atomic writes on Windows.** Retries transient Windows `ACCESS_DENIED` / `SHARING_VIOLATION` / `LOCK_VIOLATION` errors on no-replace renames, hard links, directory creation, and history journal cleanup.

## For developers

- `VaultContext::reserve_desktop` returns a reference-counted lease (`Arc<File>`) tracked via weak references; switching vaults stops the previous sync session and replaces `active_desktop_lease` so inactive vaults are unlocked once in-flight sync work ends. `SyncRuntime::enable` checks its epoch before writing the link or starting a session.
- Windows builds register `state::webview_accelerators_plugin` (`ICoreWebView2Settings3::SetAreBrowserAcceleratorKeysEnabled(false)`) in both the desktop app and the native contract harness.
- Windows test fixes: `database_session` uses a real empty file instead of `/dev/null`, `sync::backup_tests` falls back to an NTFS directory junction when unprivileged symlink creation returns `1314`, and `emoji-resolver.test.ts` raises the timeout for hashing all Noto Emoji SVGs.

- `amby db set --also NAME=VALUE` writes more cells of the row in the same file, and `--only-if NAME=VALUE` on `db set` and `db append` refuses unless a cell holds that value now. They travel as the new local mutation `setDatabaseCells`; `setDatabaseValue` is unchanged. After an older open Amby answers that it cannot read a take, the command waits for the vault and repeats it; a repeat that would change nothing is refused.
- A command that waits for a busy vault now also waits when an older open Amby cannot read it (`invalidArguments`), but only a guarded value change and a unique new row; the answer is otherwise final, and at the deadline it says the open Amby may be older.
- `amby db guide DB` and the desktop's read command `get_database_agent_guide` call one core function (`database/agent_guide.rs`). It writes nothing and changes no format.
- `AMBY_LOCK_WAIT_MS` sets how long a CLI command waits for the vault. MCP callers that wrote new options through `set_database_value` now get `unknownOption`.
- `set_database_relation` takes names for the database, row, property and targets, like `set_database_value`. The local protocol has a new mutation `createDatabaseRowWith`; `createDatabaseRow` is unchanged.
- `createDatabase` of the local protocol takes optional `databaseKind` and `labels` and there is a new mutation `createDatabaseView` (additive: sent only when used). A database that could not be written no longer leaves its empty folder behind. The desktop has a new command `create_database_of_kind`.
- A plan for a task board for people and agents (`docs/road/agent-tasks.md`); its first four steps are above.
- The history of a database records the creation of a row made in the app (`DatabaseCreatedRow`, in memory only). `undo_database_mutation` takes the deletion setting and the paths open with unsaved edits; the result has an optional `refusal`. `create_database_row` takes an optional `lane`. The reading rule for Status is `status_default_option_id` / `apply_status_defaults`; the projection cache records `database_projection_rules` and is rebuilt once. New refusal code `statusRequired` (CLI exit 2).
