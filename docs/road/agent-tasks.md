# Task board for people and agents

## Live workflow · 20 December 2026

The owner manages release work in the Amby vault, database **Amby — задачи**.
The board survives the reorganization with its existing database ID. Use the vault selected
by the owner. Never commit vault contents, handles, personal paths or session data.

1. Read the database guide and card 00. Read the assigned Key, its full note and latest
   owner comments. Check Depends on and verify evidence against the latest candidate.
2. Coordinate one writer per area. Respect existing sessions, including work begun before
   the board migration. Claim a free agent card conditionally and use a unique Session.
   Follow the guide for guarded appends and handoff. Re-read on conflict.
3. Record the revision, checks, remaining risks and next step. Move to Review for independent
   acceptance. Preserve owner checkboxes and comments. Never self-assign Owner or Later cards.
4. The owner records each device, build, action and observed result on M cards. A failed
   or unavailable step stays unchecked. Link defects and keep retest history.
5. The single review 20.12 note beside the board is a dated fallback. If live access is
   unavailable, report the gap before claiming or changing status. Older plans below describe
   the feature design and carry no scheduling authority.

## Historical implementation plan

| Step | What a user gets                                                                      | Status                         |
| ---- | ------------------------------------------------------------------------------------- | ------------------------------ |
| 1    | A wrong status is refused, never written                                              | in code                        |
| 2    | Several agents can work at the same time                                              | in code                        |
| 3    | Tasks are read by names, with filters                                                 | in code                        |
| 4    | `amby db`: short commands for any database                                            | in code                        |
| 5    | "Task board" in the New dialog, ready at once                                         | in code                        |
| 6    | "Copy instructions for an agent": the text in code, a pilot on a real project planned | in code (guide); pilot planned |

Contracts: [CLI](../cli.md), [MCP](../mcp.md), [database format](../database-format.md),
[local CLI protocol](../cli-ipc.md), [notices](../notices.md). Work follows "tests first" (section 6 of
the [sync plan](../sync-plan.md)).

## 1. What it looks like

**A person** picks New → Database → Task board and gets a board with To Do, In Progress, Review and
Done. No setup, and no agent is required. To involve one, the person opens the board menu, chooses
"Copy instructions for an agent" and pastes the text into the project's `AGENTS.md`.

**An agent** reads that text and uses four verbs:

```sh
amby db rows Tasks --where "Status=To Do"
amby db set Tasks "Miner work clothes" Status "In Progress" --if "To Do" --also "Session=agent-7"
amby db new Tasks "Fix the helmet" --set "Status=To Do" --set "Labels=characters"
amby db append Tasks 3f9a1c --file progress.txt --only-if "Session=agent-7"
```

A typo gets an answer an agent can act on:

```text
"Revew" is not an option of Status. Options: To Do, In Progress, Review, Done.
```

Nothing is specific to tasks: every database gets the same commands. The workflow reference is
[Backlog.md](https://github.com/MrLesk/Backlog.md).

## 2. What was checked

Amby 0.1.9, throwaway vaults, macOS, 2026-11-28. "Run" was observed, "code" was read.

| #   | Finding                                                                                                                                                 | How     |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| F1  | `set_database_value` writes an option that does not exist (`Status: Revew`) and reports no warning                                                      | run     |
| F2  | `optionId` accepts an option name, but the docs do not say so; a plain `"Review"` is `invalidValue`                                                     | run     |
| F3  | `amby prop set` on a row writes any text to a choice property                                                                                           | run [a] |
| F4  | Case: `in progress` is stored as typed instead of `In Progress`; a Russian `готово` does not match `Готово` at all (`find_option_id` folds only ASCII)  | run     |
| F5  | **Six parallel writers: one succeeds, five fail at once.** The vault lease is taken with `try_lock` and is never waited for                             | run     |
| F6  | With the desktop open on another vault, that collision is reported as `vaultNotActive` ("Select this vault in desktop Amby"), which is the wrong advice | run     |
| F7  | Six parallel `amby append` to one note: one succeeds, five get `revisionConflict`. Nothing is lost, but nothing is retried                              | run     |
| F8  | Two rows with one title are allowed (`Dup.md`, `Dup 2.md`), so a retried creation makes a duplicate and the title becomes ambiguous                     | run     |
| F9  | A stale revision is refused correctly                                                                                                                   | run     |
| F10 | `query_database` filters by title only and shows property, option and note IDs                                                                          | run     |
| F11 | One value change over MCP needs three IDs, a row revision and an operation ID                                                                           | run     |
| F12 | No CLI commands for databases; no MCP tools for views                                                                                                   | code    |
| F13 | `prop set` fails with `propertiesNotMigrated` in a vault the desktop has never opened                                                                   | run     |
| F14 | Options made by `add_database_property` are all gray; the app picks distinct colors (`nextOptionColor`)                                                 | run     |
| F15 | The second page of `query_database` over MCP is always `staleCursor`: the in-memory projection has a new random identity on every call                  | run     |
| F16 | Select and Status sort by the random IDs of their options, in the app too                                                                               | code    |

[a] On a copy with the `layout.json` of the CLI tests, not a vault opened by the desktop.

Already there and reusable: `create_view` and `update_view_config` (`database/views.rs`), row templates,
default options and initial values (`database/rows.rs`), the filter engine (`database/query.rs`), the
"unknown value" lane on the board, and one-click connection of agents in Settings.

Not checked: the board by eye, a delegated write through a desktop with the same vault open, Windows.

## 3. Rules for the whole plan

- The durable format does not change and nothing is migrated. Relations stay note IDs, which survive a
  rename; only output shows titles.
- Stored values that match no option stay as they are and stay visible. Only new writes are refused.
- Name lookup and validation exist once, in `amby-core`, for MCP, the CLI and the AI panel.
- Existing MCP calls with typed values, IDs and revisions keep working. The one intended change: an
  unknown option, accepted until now, is refused.
- A request the desktop may have executed is never sent twice ([cli-ipc](../cli-ipc.md)).
- Every refusal says what is wrong and what to do, in English and Russian, with a stable code in JSON.

## 4. Decisions

| Question                    | Decision                                                                                                                                                                                                                                                                     | Why                                                                                                                                                                                                   |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unknown option              | Refuse and list the options (or say the property has none yet). Options are added by an explicit command, `amby db option add`, never as a side effect of writing a value; an agent adds one only when the person asked                                                      | A typo must not become a status, yet the owner can work from the terminal without opening the app                                                                                                     |
| `prop set` on a row         | Same check                                                                                                                                                                                                                                                                   | Otherwise a side door writes what `db set` refuses                                                                                                                                                    |
| Short numbers (TASK-77)     | No counter. A row has a short handle (the last 6 characters of its ID). A database may also have a text field named `Key` (or `Ключ`, any case): its value names the row too, exactly or in any case, tried after path, title and handle; two equal keys are `ambiguousNote` | Two offline devices would issue the same number, so the person or the agent writes the key into the field; the ID already exists, is unique and survives a rename                                     |
| Two agents, one task        | `--if OLD`: set only when the current value is OLD, else `valueChanged`                                                                                                                                                                                                      | Taking a task becomes safe without locks or owners                                                                                                                                                    |
| Same title twice            | `db new` refuses and shows the existing row; `--duplicate` allows it                                                                                                                                                                                                         | A retry after a lost answer must not create a second task                                                                                                                                             |
| Where tasks live            | An ordinary database in the user's vault                                                                                                                                                                                                                                     | A vault inside a repository would put `.amby/` history and recovery data next to code and invite committing it                                                                                        |
| Who a taken task belongs to | The taker writes a name in the board's Session text property in the same write as the status (`--also`), and every later command of the agent carries `--only-if "Session=NAME"`                                                                                             | `--if` checks the status, not who took the task: a refused agent that went on appended to and handed over another's task. A catch for mistakes, not access control; people in the app are not limited |
| Who may set Done            | Written in the instructions, not enforced                                                                                                                                                                                                                                    | A fixed workflow would not suit other databases. Enforcement needs per-property grants, which do not exist                                                                                            |
| Starter                     | In the New dialog, not a module                                                                                                                                                                                                                                              | A person finds it without knowing about modules or agents                                                                                                                                             |
| Language of names           | Created in the interface language; the instructions quote the actual names                                                                                                                                                                                                   | A Russian user sees a Russian board and the agent still gets exact words                                                                                                                              |
| A Status is never empty     | A Status with options always has a value; a row without one reads as the default option (configured default, else first "not started", else first option). Nobody can clear it (`statusRequired`); a row's file is never rewritten for the reading                           | A board with a fifth empty "No value" column was noise, and an empty status gave agents a state nobody chose. Owner's decision, 2026-11-30                                                            |

## 5. Steps

### Step 1. A wrong value is never written (F1–F4, F11)

- The strict option check goes to the tool layer (`vault_tools/database.rs`). `is_valid_assignment`
  shares `validate_property_value` with the validation of stored data, which must stay tolerant.
- New code `unknownOption`, with the property and its options in the error. MCP errors carry only a
  code today, so the detail is an additive field.
- Option lookup: exact ID, exact name, then name and alias ignoring case in every script. Two matches
  at one level are an error. The stored text is always the option's current name.
- `find_option_id` is also used when the app reads notes. The Unicode rule is applied there too, as a
  separate commit with its own tests: values now shown as unknown only because of Cyrillic case become
  known, and no file is rewritten.
- `set_database_value` also takes a plain string, number, flag or list and converts it by type.
  Databases and properties may be named; rows may be named by title, path, ID or handle.
- A call needs `expectedRevision` or `expectedValue` (the `--if` of section 4); `operationId` is
  optional. An `operationId` alone is not a guard: a write that changed nothing leaves no journal,
  so a repeated request could overwrite a later change. `amby db set` without `--if` (step 4) sends
  the value it has just read.
- `prop set` on a database row goes through the same check for that database's properties, and then
  does not need the property groups (F13).

Done when tests written first are green for: a typo, case in Latin and Cyrillic, alias, list, number,
ambiguous names, `expectedValue` met and not met, an existing unknown value left intact byte for byte,
CRLF and BOM; in the core, CLI, MCP and AI proposals.

### Step 2. Agents do not collide (F5–F7)

- A write waits for the lease: short retries with jitter, at most 10 seconds, then `vaultBusy`.
- The desktop is asked only while the lease is taken. Its `vaultNotActive` means nothing was executed,
  so waiting goes on until the same deadline. If the lease never frees, the answer is `vaultBusy`.
  After any lost answer there is no retry.
- The `vaultBusy` text no longer advises closing Amby first: another command may be the holder.
- `append` re-reads and repeats after a conflict, for the same 10 seconds: nothing was published, and adding the
  same lines to newer text is what was asked. `write` still fails, because it replaces text.

Done when 8 processes with 24 operations each (rows, values, appends) all succeed and every row and
line is there once; a command waits and then succeeds; a vault that stays busy, a desktop on another
vault and a killed holder end as described; the same with the desktop open on this vault and on
Windows (both open).

### Step 3. Reading by names (F10, F15, F16)

- `query_database` takes `where` (equal, not equal, empty; all must hold) and `sort`, through the
  existing filter engine. An unknown option in a filter is an error, not an empty list. "Not equal"
  for a Multi-select or a relation is refused: the engine has no such operator.
- Rows gain `handle` and `display` (property names, option names, related titles); `values` stays.
  In the AI panel without vault search, titles of another database's rows are not shown.
- A cursor is bound to the database and its manifest instead of one call.
- Options sort in their own order. This also changes saved views that sort by a Select or Status.

Done when "open tasks of the agent" is one call that needs no second one to be understood, and paging
keeps its order under filters.

### Step 4. `amby db` (F8, F12)

```sh
amby db list
amby db show Tasks                   # properties and their options
amby db rows Tasks [--where "Status!=Done"] [--sort Status] [--limit N]
amby db new Tasks TITLE [--set "NAME=VALUE"]... [--template NAME] [--duplicate] [--dry-run]
amby db set Tasks ROW NAME [VALUE]... [--if OLD] [--dry-run]
amby db link Tasks ROW NAME [TARGET]...
```

- `db new` creates the row with all its values in one operation, using the existing initial values and
  default options. A bad value creates nothing.
- Text output is one row per line: handle, title, then the values. `--json` follows the CLI schema.
- Examples use double quotes, which work in sh, PowerShell and cmd.
- A vault without the Databases module answers `moduleDisabled` with how to turn it on.

Done when the scenario of section 1 passes end to end from the CLI, including in a vault the desktop
has never opened, and the help fits the two languages.

As built (differences from the plan above):

- `db new` uses the database's default template when `--template` is not given, as the app's New does;
  MCP `create_database_row` is unchanged (an empty row, no title check). The title check and the
  creation happen under one hold of the vault. The desktop is sent a new mutation, `createDatabaseRowWith`.
- `db set` reads the cell, then guards the write with it (or with `--if`); `--if` repeats for a multi-select.
- `db link` and MCP `set_database_relation` take names; `db rows` follows the cursor up to 1000 rows.
- A new row now keeps every value asked for and writes it under the property's stored key (a renamed
  property, a name that is no header key); before, such a value was dropped or written under the new name.
- Not done: `db show` does not name a relation's target in text (it is in `--json`); not run on Windows,
  with the desktop open on the same vault, or natively.

### Step 5. Task board (F14)

- New → Database asks: Empty or Task board. The choice is a list that can grow; Empty stays first.
- The board has Status (default To Do), Assignee, Labels, a "Depends on / Blocks" relation, the views
  Board (grouped by Status, first) and Table, and a template with Description, Acceptance criteria (with one
  unchecked item that has text) and Notes. Creation is one operation: a failure leaves nothing behind.
- The same builder serves MCP (`create_database` with `kind: "taskBoard"`), so there is one definition.
- MCP `create_database_view` (name, layout, group) for other databases. Distinct option colors move to
  the core.
- Strings in all languages; `npm run build:desktop`, a check in the native app and in the browser adapter
  (which must hide the choice if it cannot offer it).

Done when a first-time user makes a board in three clicks; a drag changes one line of one file; a
change by the CLI appears on the open board; undo works; keyboard and narrow window are checked.

As built (differences from the plan above):

- One builder, `mutations/kinds.rs` (`DatabaseKind`: `empty` is byte-for-byte `create_database`, `taskBoard`).
  The whole manifest (properties, the self relation with its reverse, two views, template) is built in
  memory, validated by `validate_manifest` and published once. `create_database` also no longer leaves
  its folder behind when the manifest cannot be built or written.
- Names are labels passed in (19 keys, `kind_label_keys`); the core has the English ones. The app sends
  the labels of the interface language through a new command `create_database_of_kind`; MCP
  `create_database` takes `kind` and `labels` (on the wire the kind is `databaseKind`, because `kind` is
  the tag of the request). Assignee options are "Agent" and "Owner": neutral enough for a person
  without agents, who simply leaves it empty.
- Option colors follow the option editor's rule (`next_option_color`); a test keeps the palette equal
  to `src/themes/palettes.ts`. Status colors are fixed (To Do gray, In Progress blue, Review amber, Done green); Assignee and `add_database_property`
  and the app's property creation use the same rule; replayed creative-workshop builds keep gray.
- The Board view carries `group` exactly as the app writes it after a column property is picked, with an
  empty `layoutConfig` (the keys the app adds later are unknown to the board layout and would warn);
  the cards hide the two relations and Session. Rows made by `create_database_row`, `db new` and the app
  start at To Do through the property default; the app's toolbar "New" and `db new` also apply the template.
- Also `create_database_view` (MCP), `amby db create PARENT NAME [--kind task-board]` and
  `amby db view add DB NAME [--layout] [--group]`, both with `--dry-run`.
- The dialog is New → Database → a radio list (Empty, Task board) above the name → Create: four
  clicks, or three and Enter; the name offered follows the choice. The browser fallback creates no
  databases and offers no choice.
- Checked in the native app (macOS, `npm run test:native:task-board -- en|ru`): New → Database → Task
  board, four columns named in the language, a card, a drag (one line of one file changed, the manifest
  not), `amby db set` against the open desktop (the card moves on the board), dark and the smallest window
  (720 × 480, the window's `minWidth`; 375 px is not reachable natively). That check found that the labels
  were sent as key names (`status`) because `:` is i18next's namespace separator; fixed with a test.
- Not done: screenshots (the screen was locked), keyboard-only creation and undo/removal natively, a
  Windows run, and a run with a desktop that has the vault open from another process.

### Step 6. Instructions and pilot

- The board menu gets "Copy instructions for an agent"; `amby db guide Tasks` prints the same text
  from the same core function, built from the real names and options.
- The text is under 40 lines: list, take with `--if`, record progress, move to Review, never set Done
  unless told, what to do on each error. It says that this is a convention, not a permission.

As built (the instructions; the pilot is still planned):

- One pure function, `database/agent_guide.rs` of `amby-core`, renders the text from a manifest;
  `vault_tools/database_guide.rs` reads the database and calls it. `amby db guide DB` (`--json`: `databaseId`,
  `name`, `path`, `text`) and the desktop command `get_database_agent_guide` both call it, so they cannot
  differ. It is a read: no file is written and no durable format changed.
- The text is Markdown, English prose whatever the language of the names, always under 40 lines (the list of
  choice properties is capped, with a pointer to `amby db show`). Commands name the database by its ID, a row by
  `HANDLE`; only `db new` takes a `"TITLE"`; the vault only by its folder name, with `--vault PATH` or
  `AMBY_VAULT`. Reading and appending are `amby db cat DB ROW` and `amby db append DB ROW --file PATH`: they
  resolve the row like `db set`, then run the existing `cat`/`append` on the row's path, and an append is
  refused (`notFound`) if the note at that path no longer has the row's ID. `amby cat` and `amby append`,
  which take a title, stay as they are. The text asks for a UTF-8 file because Windows PowerShell 5.1 pipes
  non-ASCII text as `?`.
- The workflow is the Status property that groups the first board view that groups by a Status (a board that
  groups by something else is skipped), else the only Status property, else none. Roles come from the groups
  of its options, never from words: start is the first `notStarted`, working the first `inProgress`, review
  the last `inProgress` when it differs, done every `done` option. A missing role drops its lines, and a
  database without a workflow gets the general commands.
- A name that is not safe in double quotes in sh, PowerShell and cmd, or in `NAME=VALUE` (anything but letters
  and digits of any script, single inner spaces and `. _ - ( ) ,`; a leading `-`; over 60 characters; one that
  another name equals in any case or as an alias), is given by its ID in commands. Names shown in prose are
  normalised: one line, no backtick, no control or direction character, bounded.
- The desktop item is in the "⋯" menu of the database page (the one menu of the whole database; the view
  tabs' menus belong to one view). The browser fallback hides it (`supportsAgentGuide`). A copy that fails is
  one warning in the notification centre; a success is silent, like the other copy actions.
- Tests: the core renderer (English, Russian, no Status, Status that groups nothing, missing roles, many
  properties, hostile names and titles); the CLI runs the commands found in the text against a fresh board in
  English, in Russian and with hostile names (create, list, read, take, a second agent's `valueChanged`, append,
  review, never Done); a same-titled note outside the database and a same-named database in another vault stay
  byte-identical, an ambiguous title is refused, Cyrillic round-trips, a BOM and CRLF note keeps its bytes,
  and six parallel appends by handle all land, plus a snapshot of the vault before and after, a wrong vault and the refusals.
- Pilot round 1: the guide now says to take a task before changing anything and to continue only if that
  succeeded, to run one command at a time and check its exit code, that an empty list with exit 0 means no
  rows, that a relative `--file` is resolved from the current folder, to read the whole note, to touch the
  criteria only when asked, and what `invalidArguments` or `desktopProtocolVersion` mean (an older open
  Amby). Text errors of the CLI end the first line with the stable code (`[valueChanged]`).
- Fault from the pilot, fixed narrowly: an older desktop with another vault open answers a newer mutation
  with `invalidArguments`, which the CLI took as final while the lease was only busy. `invalidArguments` cannot
  be proved to precede every write, so only a request that guards itself is asked again (a guarded value
  change, a unique new row); at the deadline the desktop's code comes back with a hint that the open Amby may be
  older. See [cli-ipc](../cli-ipc.md#older-desktop).
- Pilot round 2 (two agents, throwaway vault, 8 tasks): 0 technical failures and 6 correct refusals; but 2 tasks
  got a doubled report, one hand-over was made on another agent's task and `cities.txt` was overwritten; nothing was
  lost on the board. Agent A's take was refused (`valueChanged`), yet its chained script appended to and handed over
  agent B's task, because `--if "In Progress"` checks the status, not who took it; B also appended to a task it
  had failed to take.
- Binding a task to its taker (no durable-format change, no new property): `db set ... --also "NAME=VALUE"`
  writes more plain values of the row in the same one publication, all or nothing (a relation or the same
  property twice is `relationValue` or `repeatedProperty`), and `--only-if "NAME=VALUE"` on `db set` and
  `db append` refuses with `valueChanged` (property and current value) unless the cell holds that value now.
  For `set` the guard is compared under the lease like `--if`; for `append` it is checked on the text whose
  revision the commit verifies, again on every retry. Both travel as a new mutation kind, `setDatabaseCells`,
  which an older desktop cannot read, so no guard can be ignored; plain `db set` keeps its kind byte for byte.
  After an unread answer the new kind is asked again like the plain guarded change (its primary cell is guarded);
  a repeat whose primary cell already holds the new value is refused as `valueChanged` under the lease, so a
  no-op repeat never overwrites another writer's Session. A third writer who puts the start value back makes the
  repeat a fresh take (accepted, as for the plain change). The core checks the grant and the Databases module as for
  `set_database_value`; MCP and the AI panel are unchanged (they do not expose it).
- The guide recognises the Text property the board calls its session (`Session`, `Сессия`, any case; the names
  are in one list in `kinds.rs`, a test keeps them equal to `src/locales/resources.ts`) and then says: choose an
  AGENT name once, take with `--also "Session=AGENT"`, append with `--only-if`, hand over with `--only-if`,
  stop for good at the first refusal, and do not chain the take with later steps. Without that property it only
  adds the rule not to chain. It says plainly that this catches mistakes and is not access control.
- Pilot round 3 (2026-11-30, the same setup, 8 tasks, with the Session guard): each task was taken, reported
  and handed over by one agent; 5 correct refusals, after which nothing more was done for those tasks; no wrong
  status, no doubled report, no overwritten file. The guard itself refused nothing in this round (the agents
  stopped by themselves); its refusals are proven by tests. One agent chose the name `B`, which is not unique.
- The menu item is checked natively on macOS in both languages: the clipboard equals what `amby db guide` prints.
- First Windows CI run (2026-12-01): the guide's `--file PATH` had no quotes, so a POSIX shell on Windows ate the
  backslashes of the path. The guide now says `--file "PATH"`; the end-to-end test uses a path with a space.
- Not done: five real tasks of the owner, and a Windows run.

- Pilot: the owner runs five real tasks with at least two agents at once. The measures: no wrong
  status, no lost edit, no manual repair, and the number of failed commands per task.

## 6. Order

1 and 2 fix existing faults and are worth doing alone; they go first and can be released separately.
3 → 4 → 6 is the useful minimum for agents; 5 depends only on 1 and makes it visible to everyone. Work
starts from `dev`, one branch per step.

Every step: `npm run verify`, `npm run rust:test`, strict Clippy, updated contract documents and
`updates/upd_next.md`. Steps 2 and 5 also need a native build and a Windows run; without the Windows
run the step is reported as not finished.

## 7. Risks

| Risk                                            | Answer                                                                                 |
| ----------------------------------------------- | -------------------------------------------------------------------------------------- |
| A script relies on writing new options over MCP | Release note; the error lists the options                                              |
| Waiting hides a hang                            | A 10-second limit and a clear `vaultBusy`                                              |
| Sync brings two values of one cell              | Existing conflict rules; `--if` protects one machine only, and the instructions say so |
| The agent edits files directly                  | Allowed, as for any external editor; the board shows an unknown value in its own lane  |
| Handles collide                                 | An ambiguous handle is an error that lists the rows                                    |

## 8. Not planned

Numbered tasks, a web interface, Backlog.md import or format compatibility, enforced transitions,
dependency scheduling, starting agents from Amby.

## 9. Manual check on macOS, 2026-11-30

Found by hand on the branch, fixed the same day (each has tests; the native script covers the first two):

1. **Undo after creating a card.** Drag card A, add card B from a column's "+", close it, press Undo: A's move
   was undone and B stayed. Creating a row in the app is now a step of the database's history; Undo removes
   B through the app's own restorable deletion (system trash or archive by the setting) only if its file is
   still byte for byte what creation wrote, and otherwise refuses with one notice and never touches A.
2. **"Create new template" created an empty page.** The last item of the New menu is "Empty page".
3. **Focus after Esc.** Closing the create-database dialog or the new-card dialog sent focus to the page body;
   it now returns to the control that opened the dialog, but only when the dialog was dismissed (Escape, the X, a click outside, Cancel), never when an action closed it: a focused tree row would otherwise receive Delete or F2 for the note the person just left (shared in `Dialog`).
4. **An empty fifth column.** Decision: a Status is never empty (section 4), so a Status board has exactly its
   options as columns; rows without a stored value read as the default option and their files stay as they are.
