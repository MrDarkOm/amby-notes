# Amby CLI

> Looking for a friendly guide with examples? See the [CLI and MCP user guide](guide/cli.md) ([Русский](guide/cli.ru.md)). This file is the technical contract.

## Installation

The desktop installer includes the standalone CLI. Its location depends on the
package.

- **Settings → General → Command line → Set up** puts `amby` on PATH. On
  macOS and Linux it links the bundled CLI as `~/.local/bin/amby` (an AppImage
  gets a small wrapper script there). When a new login shell does not already
  search `~/.local/bin`, it appends one PATH line, between `# >>> Amby: the amby
command >>>` markers, to `~/.zprofile` (zsh), `~/.bash_profile` or
  `~/.profile` (bash, sh). Other shells get the link and a note to add the
  folder themselves. On Windows it adds the folder of the installed app to the
  user `Path`. An existing `~/.local/bin/amby` that Amby did not create is never
  replaced. **Remove** deletes the link and exactly the marked lines, or the
  folder from `Path`; open a new terminal after either change.
- Manually on macOS, use `/Applications/Amby.app/Contents/MacOS/amby` if Amby is in
  Applications, or link it into a directory already on PATH.
- Manually on Windows, run `amby.exe` from the folder that contains the installed
  Amby executable, or add that folder to your user PATH.
- On Linux, packages with installed executables include `amby`. For an AppImage
  use `./Amby.AppImage --amby-cli --help`; the `--amby-cli` argument runs the
  CLI inside the image and passes through the remaining arguments and stdio.

For developers, `npm run build:desktop` builds the app and the bundled CLI
for the same target and profile. Build or install the standalone binary from
the repository root with Cargo if you only need the CLI.

```sh
cargo build --locked -p amby-cli
target/debug/amby --help
cargo install --locked --path crates/amby-cli
```

## Commands

`amby --help` or `amby help` opens the command index. Use
`amby db --help`, `amby db set --help`, or `amby help search` for the
arguments, options, and examples of a group or command. Use `--lang en` or
`--lang ru` to choose the help and diagnostic language for that invocation.
Interactive help uses color when supported. Set a nonempty `NO_COLOR` to
disable it. Redirected and JSON help use plain text.

Value-taking options accept `--flag VALUE` and `--flag=VALUE`. Use the latter
for a value that starts with `--`, such as `--tag=--work`. A standalone
`--` ends option parsing so the rest of the arguments are passed literally.
Repeatable options are marked in command help. If you give `--vault` or
`--file` more than once, the last path wins. MCP write access uses
`--allow-write` for the whole vault or `--allow-write=FOLDER` for one folder.

```sh
amby --vault /path/to/vault ls
amby vault list
amby vault use /path/to/vault
amby vault current
amby doctor --json
amby ls Projects
amby cat 'Projects/Meeting.md'
amby --vault /path/to/vault cat '/path/to/vault/Projects/Meeting.md'
amby view 'Projects/Meeting.md'
amby view 'D:\Vault\Amby\Light novels.md'
amby outline 'Projects/Meeting.md'
amby section 'Projects/Meeting.md' 'Plan' | amby view -
amby history list 'Meeting'
amby history restore 'Meeting' 01JC0000000000000000000001 --dry-run
amby search --json 'meeting agenda'
amby search --tag work --property status=active --folder Projects
amby links 'Meeting'
amby backlinks 'Meeting'
amby tags
amby open 'Projects/Meeting.md'
amby templates
amby daily
amby db list
amby db rows Tasks --where "Status=To Do"
```

Vault selection uses `--vault`, then `AMBY_VAULT`, then the CLI default from
`vault use`, then the last vault recorded by the desktop app. `vault use` writes
only the CLI preference in the desktop's per-user app data directory. Set
`AMBY_APP_DATA_DIR` to use a separate settings directory, for example in tests.

`vault current` prints just the resolved absolute vault path and a newline.
Redirected output gives the path literally for shell scripts. Terminal output
escapes invisible controls. With `--json`, read the path from `data.vault`.
On Windows the path has no `\\?\` prefix (for example `C:\Notes`), so `cd` works
in `cmd` and PowerShell; `vault use` and `doctor` print it the same way. A path
that only works in the long form (260 characters or more, a trailing dot or
space, or a device name) keeps the prefix.

`doctor` reports the resolved vault, its selection source, the local desktop
connection, enabled modules, index snapshot health and pending structural
recovery. It checks the current state without creating a lease, rebuilding the
index or resuming recovery. The JSON fields are:

- `vault` and `source`, with `flag`, `environment`, `cliDefault`, or
  `desktopLastOpened` identifying the selection.
- `desktop.reachable`, `desktop.protocol` (`match`, `mismatch`, or `unknown`)
  and `desktop.holdsLease`, which is null when status could not be confirmed.
  An older desktop may be reachable while its protocol status is unknown.
- `modules` with `databases`, `templates`, `daily`, `bundles` (Supernotes)
  and `creative`. An unreadable workspace config gives null for each state.
- `indexSnapshot` as `fresh` when the current snapshot can be used or
  `fallback` when reads must use the vault files.
- `pendingRecovery` as true when a structural journal exists, false when
  absent, or null when its location cannot be inspected.

`history list NOTE [--limit N]`, `history show NOTE VERSION` and
`history restore NOTE VERSION [--dry-run]` browse and restore saved note
versions. `list` and `show` are strictly read-only: they read committed history
(including legacy per-file metadata) without creating locks, migrating
manifests or touching unfinished journals. `list` prints the version ID, creation
time, reason and size; redirected output gives the time in Unix milliseconds,
a terminal shows it as a local `YYYY-MM-DD HH:MM`. `show` prints the version's exact
UTF-8 bytes; `--json` returns `id`, `path` and `content`. Both `show` and
`restore` verify that `VERSION` belongs to `NOTE` and return `notFound`
otherwise. `restore` snapshots the current note first so the restore itself can
be undone, preserves exact snapshot bytes, returns `revisionConflict` without
writing when the note is saved while it runs, refuses while a structural operation
is unfinished. On macOS exFAT and FAT disks it writes a separate copy beside the note
instead of replacing it: `--json` then has `asCopy: true`, and `path` names the copy. It delegates through local IPC when desktop Amby holds the
vault lease. An older desktop refusal stays final with `olderDesktop: true` and
a compatibility hint.

With a vault selected, CLI arguments that name vault files or folders accept
vault-relative and absolute paths. This includes note paths, database folders
and row paths, and `--folder`. The CLI uses the canonical vault path to resolve
aliases such as macOS `/tmp` and symlinked vault roots. On Unix, it also compares
directory device and inode when canonical root spellings differ, so a case
variant matches only when the filesystem resolves it to the same folder.
The result goes through the command's usual vault-relative checks, including
visibility and write scope. Paths outside the vault, hidden paths such as
`.amby/`, and symlinks inside the vault are refused. MCP and the desktop AI
panel use vault-relative paths. `--file` and the source file for `attach`
continue to use local filesystem paths.

Use a Markdown path inside the selected vault, a note title, or an `amby-id` to name a note.
An exact path disambiguates duplicate titles and IDs. The title is the Amby
title, the first H1 or the filename stem, in that order. The CLI uses the
desktop's search, tag and link rules. If there is a usable index snapshot, it
checks the exact set of visible notes and their size and modification stamps.
Otherwise it reads the Markdown into a temporary in-memory catalog. Neither
path writes an index or assigns identities. Notes without IDs can have temporary
path-based keys in the results.

`search` takes an optional text query and any number of filters. Every filter must
match. `--tag TAG` also matches nested tags (`work` finds `work/review`). `--property
NAME` requires the header key; `--property NAME=VALUE` also requires the value, or
one item of a list, to equal `VALUE`. Names and values ignore case in every script,
so `статус` finds `Статус`. `--folder` keeps the notes inside one visible
folder, and `--limit` caps the results (50 by default). A search needs a query or a
filter.

`view NOTE|- [--props] [--plain] [--mouse]` opens a full-screen, read-only Markdown viewer in an interactive
terminal. Use the arrow keys or `j`/`k` to scroll, Page Up/Page Down or `b`/Space
to page, Ctrl+U/Ctrl+D to move by half a page, and Home/End or `g`/`G` to jump
to the start/end. Press `/` and enter a case-sensitive query to find and highlight
text. Use `n`/`N` to move between matches. Ctrl+X, `q` or Escape exits, with
`й` and Ctrl+Ч available on a Russian keyboard. The footer shows the visible
line range and progress through the note.
It accepts the same vault references as `cat`, an absolute Markdown path, or `-`
to render UTF-8 Markdown from stdin (for example `amby section NOTE HEADING | amby view -`).
An absolute path or `-` works without selecting a vault. If you pass `--vault` with
an absolute path, the file must be visible inside that vault.
`--props` shows frontmatter as an indented YAML block above the body.
`--plain` prints the formatted note to the terminal (with colors) instead of
opening the viewer. `--mouse` lets the mouse wheel scroll the viewer three lines
per notch; it is off by default because capturing the mouse stops the terminal
from selecting and copying text. Both switches only affect the interactive
viewer, so redirected output is the same with or without them.
Redirected output and `TERM=dumb` produce plain formatted text. Formatted output,
including redirected `view`, replaces invisible Unicode format controls in the
body with `�`. The interactive title escapes them visibly. A nonempty
`NO_COLOR` disables Markdown colors. `--json` returns note metadata and source. For a
standalone file the path is absolute (or `"-"` for stdin) and the ID is null if the file has no
trusted Amby ID.

`outline NOTE` lists ATX headings (`#`–`######`) outside frontmatter and fenced
code blocks with 1-based line numbers (`line<TAB>### Heading` in text mode, or
`path`, `headings`, `total` and `lines` in `--json`). A note without headings
prints nothing when redirected and `No headings.` on a terminal. `section NOTE HEADING [--occurrence N]`
prints the exact Markdown text of one heading section up to the next heading of
the same or a higher level (case-insensitive, leading `#` optional). Both are
strictly read-only and share `amby-core`'s rules with MCP (`get_outline` /
`read_section`). A missing heading returns `headingNotFound` (exit 3); a repeated
heading without `--occurrence N` returns `headingNotUnique` (exit 4).

Tab-separated output keeps the same debug escapes for quotes, backslashes,
control characters and nonprinting Unicode when redirected. On a terminal,
single quotes, double quotes and backslashes are printed literally. Controls
such as tabs, newlines and bidirectional markers inside fields stay escaped.
Refusal details on stderr (options, candidates, current values) follow the same
rule: readable on a terminal, escaped when stderr is redirected.
When stdout is an interactive terminal (and `--json` is not set), `db rows`,
`db show`, `prop list`, `info`, and `search` align their columns to the terminal
width and lightly style headers and status pills (respecting `NO_COLOR` and
`TERM=dumb`). Other commands with tab-separated output, such as `doctor`,
`history list`, `outline`, `links` and `tags`, line up their columns with spaces
on a terminal. Commands that print text verbatim (`cat`, `section`,
`history show`, `db cat`, `db guide`, `completions`) never change it. Redirected
or piped output always keeps the exact tab-separated format.

## Shell completions

Generate static completion scripts for commands, subcommands, and options from
the CLI's command metadata:

```sh
# PowerShell (5.1 and 7+)
amby completions powershell | Out-String | Invoke-Expression

# Zsh
eval "$(amby completions zsh)"

# Bash
eval "$(amby completions bash)"

# Fish
amby completions fish > ~/.config/fish/completions/amby.fish
```

`completions` does not require a vault. With `--json`, it returns `shell` and
`script`.

`open` asks the desktop app to navigate to the note through its regular vault
activation and save flow. The CLI reports successful dispatch. Set
`AMBY_DESKTOP_BIN` to the executable path for development builds. Installed
builds are found next to the CLI, via LaunchServices on macOS, or on PATH on
other platforms.

## Editing notes

```sh
printf '# Meeting notes\n' | amby new 'Projects/Meeting'
printf 'Decisions\n' | amby append 'Projects/Meeting.md'
amby write 'Projects/Meeting.md' --file new-body.md --dry-run
amby write 'Projects/Meeting.md' --file new-body.md
amby edit 'Projects/Meeting.md'
amby patch 'Projects/Meeting.md' --old 'Draft' --new 'Final' --dry-run
amby patch 'Projects/Meeting.md' --old 'TODO' --new 'DONE' --all
amby section 'Task' 'Acceptance criteria' --check 2
amby section 'Task' 'Notes' --append '- Called the supplier'
amby section 'Task' 'Notes' --replace - --file notes.md --dry-run
```

A note named by a path may leave out `.md` (`Projects/Meeting`) in every command that takes a note; an
exact existing path is tried first, then the path with `.md`, then a title or ID.

`new`, `append` and `write` take UTF-8 from stdin or `--file`. A new note takes a
path in an existing vault folder, adds `.md` when needed, and creates
a new `amby-id`. It fails if that path already exists or if the supplied source
has an `amby-id`. Use `append`, `write`, `edit` or `patch` with a path, title, or ID for an
existing note. `append` begins on a new line when the source ends without one.
`write` replaces the Markdown body and expects input without a frontmatter
header. A complete existing envelope and BOM are kept byte for byte. Inserted
lines use the original body’s line-ending convention, or the envelope’s
convention when the body has no line endings.

`edit NOTE [--dry-run]` opens the note's Markdown body in `$VISUAL` (or `$EDITOR`
when `VISUAL` is unset) using a temporary `.md` file, then commits through the
same writer as `write`: untouched frontmatter and BOM stay byte-identical, no-op
edits write nothing and take no snapshot, non-zero editor exits abort without
writing (`editorFailed`), and concurrent edits on disk are refused with
`revisionConflict` (exit 6).

`patch NOTE --old TEXT [--new TEXT | --file PATH] [--all] [--dry-run]` replaces
an exact body fragment (never frontmatter) using the same rules as MCP
`edit_note`. When neither `--new` nor `--file` is passed, replacement text is
read from stdin. An empty `--new=` deletes the matched fragment. Line endings
follow the note's own convention. Missing fragments return `textNotFound`
(exit 3); multiple matches require `--all` or return `textNotUnique` (exit 4).
`--json` adds `replacements` alongside the standard edit fields.

`section NOTE HEADING` with one of the edit options changes a section found by its
heading, so the caller does not have to copy exact text. The heading is matched as in the read
form (case-insensitive, leading `#` optional, `--occurrence N` for equal headings;
`headingNotFound` exit 3 and `headingNotUnique` exit 4). The section is the heading line
and everything under it up to the next heading of the same or a higher level, subsections included.

- `--append TEXT` adds the text after the last non-blank line of the section, so the blank
  lines before the next heading stay. In an empty section it goes after one blank line. It does not
  add a blank line between paragraphs: begin the text with a line break for that.
- `--replace TEXT` replaces the body under the heading (subsections included). The heading line
  and the blank lines directly after it and before the next heading are kept.
- `--check N` and `--uncheck N` (repeatable) tick or untick the Nth checklist item (`- [ ]`,
  `* [x]`, `1. [ ]`; nested items count, code blocks do not) of the section, counted from 1. Only
  that one character changes, and an item already in the wanted state is left alone. A number the
  section has no item for is `itemNotFound` (exit 3).
- `TEXT` may be `-`: the text is then read from `--file PATH`, or from stdin when there is no `--file`.
  `--file` with anything else is a usage error. Give one of `--append`, `--replace` or
  `--check`/`--uncheck` at a time; without any of them `section` only reads.

Only the bytes of the change are written: the header, a BOM, the other sections and the note's
line endings stay as they were (the text is converted to the note's own line endings). A changed
note gets a `cli-edit` snapshot like `patch`, `--dry-run` prints the diff, and a concurrent change is
`revisionConflict`. `--json` has the same fields as `patch` (`changed`, `snapshotId`, `diff`).

A changed existing note gets a byte-exact history snapshot before publication,
including when automatic history is disabled. CLI snapshots carry `cli-edit`.
A no-op creates no snapshot. `--dry-run` prints a unified diff and creates
neither notes nor metadata. A new note’s confirmed write generates its own ID.
When desktop Amby is open, an edit from the CLI arrives as an external change.
The normal conflict flow protects unsaved edits. A conflicting `write` returns
`revisionConflict` so the caller can read the latest bytes and retry; `append`
[repeats itself](#several-commands-at-once).

## Workspace modules

`amby modules` opens a checkbox list when both input and output are terminals.
Use ↑/↓ or j/k to move, Space to toggle and Enter to review the pending
changes. Press Enter again to save, or Esc or q to cancel. A nonempty
`NO_COLOR` disables the terminal styling.

When redirected, the command prints tab-separated ID, checkbox, name,
prerequisites and dependents. `amby modules --json` returns the same
`modules` data as the MCP and AI panel's `list_modules` tool. Each entry
contains `id`, `name`, `description`, `enabled`, `requires` and `requiredBy`.

```sh
amby modules --json
amby modules enable creative daily --dry-run --json
amby modules enable creative daily
amby modules disable databases --with-dependents
```

Names in either UI language and short or canonical IDs match
case-insensitively. Enabling Creative Studio also enables Databases.
Disabling Databases while Creative Studio is selected returns
`moduleRequired` with its dependent IDs unless you include the dependent
modules in the command or pass `--with-dependents`. Use `--dry-run` to
inspect the whole change without writing.

The command changes the running preset in the selected workspace. With
the workspace open in Amby, it sends the change to the desktop. With the
workspace closed, an older workspace without the own-preset marker must be
opened and updated by Amby before the CLI can change it.

## Templates and daily notes

```sh
amby templates
amby new 'Projects/Standup' --template Meeting
amby daily
amby daily --date 2026-11-20 --template Daily
printf -- '- Called the supplier\n' | amby daily append
```

A template is any Markdown note in the templates folder (`Templates/` unless the
Templates module is set to another, see [vault format](vault-format.md#templates-and-daily-notes)),
named by its path there without `.md` (`Work/Review`); a vault path ending in `.md` works too. `templates` lists
them. `new PATH --template NAME` creates the note from the template instead of from
stdin: the template's own `amby-id` is dropped so the new note gets a fresh one, and
`{{title}}` (the new file name), `{{date}}` (`YYYY-MM-DD`) and `{{time}}` (`HH:MM`,
local time) are filled in everywhere, header included. Everything else, other header
fields and other apps' metadata included, is copied as written. The template is never
changed. A placeholder that makes the header invalid YAML returns
`invalidFrontmatter` and creates nothing.

`daily` opens the note for a day, `Daily/YYYY-MM-DD.md` unless the Daily notes module is
set to another folder, and creates it when it is missing, from `--template` or the
module's template (its `{{title}}` is the date). The flags win over the settings. It reports the
path and `created`. `--date` picks another day and `--folder` another folder (`.` for
the vault root); a missing folder is created by the rules for a new note's path.
`daily append` adds stdin or `--file` at the end, creating the note first if needed.
An existing note is never recreated or replaced; appending to it takes a history
snapshot as `append` does. `--dry-run` previews both. When the Templates or Daily notes
module is switched off in Settings → Modules, its commands return `moduleDisabled`.

## Properties

```sh
amby prop list 'Meeting'
amby prop set 'Meeting' status paused
amby prop set 'Meeting' priority 3 --type number
amby prop set 'Meeting' people Ann Bob
amby prop set 'Meeting' status
amby prop style 'Meeting' status --type select --icon 'amby-icon:circle-chevron-down:' \
  --settings '{"options":["active","paused","done"],"default":"active","colors":{"done":"green"}}'
amby prop rename 'Meeting' status state
amby prop order 'Meeting' state tags
amby prop delete 'Meeting' state
```

A property's value lives in the note's YAML header; its presentation (type, icon and
settings) lives in Amby's property groups, as described in the
[vault format](vault-format.md). `prop list` shows every header key except `amby-*`
with its value, list items, type, icon, settings and whether it comes from the
template of basic properties. Settings are JSON: `options`, `default` and `colors`
(a colour name per option).

`prop set` creates a missing property. Several values make a list, and no value
clears the value. Put `--` before a value that starts with `-`, as in
`amby prop set Meeting delta -- -5`. `--type` gives a new property its type or changes the type of an
existing one; the types are `text`, `number`, `checkbox`, `date`, `select`, `list`
and `url`. `prop style` changes only the presentation and leaves the header bytes as
they are. It needs at least one of `--type`, `--icon` and `--settings`. `prop order`
puts the named properties first, in that order; the others follow.

Every write rewrites only the affected header line and keeps the BOM and line endings.
It takes a history snapshot of the previous note first only when the vault's history is on (the
`cli-property` version of a property write follows Settings → History, unlike the `cli-edit`
version of `append`, `write`, `patch` and `section`, which is kept even when history is off). A note without `amby-id`
accepts value edits and deletions in its header (no ID is added) but not styling or
renames, which are keyed by the ID. A vault whose properties Amby has not yet
migrated is read-only until the desktop opens it once. When desktop Amby has the
vault open, property writes run in the app, which refreshes its properties panel.

On a row of a database, a property of that database takes only values it accepts: an
option is matched in any case and stored by its name, and one the property does not have
returns `unknownOption` with the list, writing nothing. `--type` does not skip the check.
Such an edit does not need the property groups, so it works in a vault the desktop has
not opened yet. Other notes and other properties are not checked.

## Databases

```sh
amby db list
amby db show Tasks
amby db guide Tasks
amby db cat Tasks 3f9a1c
amby db view Tasks 3f9a1c --props
amby db append Tasks 3f9a1c --file progress.txt
amby db rows Tasks --where "Status!=Done" --where "Labels=characters" --sort "Status" --limit 100
amby db new Tasks "Fix the helmet" --set "Status=To Do" --set "Labels=characters" --set "Labels=props"
amby db new Tasks "Fix the helmet" --template "Bug" --file description.md --dry-run
amby db set Tasks "Fix the helmet" Status "In Progress" --if "To Do"
amby db set Tasks "Fix the helmet" Status "In Progress" --if "To Do" --also "Session=agent-7"
amby db append Tasks 3f9a1c --file progress.txt --only-if "Session=agent-7"
amby db set Tasks "Fix the helmet" Labels characters props
amby db set Tasks "Fix the helmet" Session
amby db link Tasks "Fix the helmet" Epic "Launch"
amby db link Tasks "Fix the helmet" "Depends on" "Miner work clothes" 3f9a1c
amby db create . Tasks --kind task-board
amby db create Projects Notes --dry-run
amby db rename Tasks Backlog
amby db field add Tasks Estimate --type number
amby db field rename Tasks Estimate "Story points"
amby db relation add Tasks Epics Epic Tasks --single
amby db field add Tasks Area --type select --option Web --option API
amby db option add Tasks Status Blocked --group inProgress
amby db view add Tasks "By person" --layout board --group Assignee
```

These commands work on any database of the vault, in a vault the desktop has never opened,
and use double quotes, which work the same in sh, PowerShell and cmd. They need the Databases
module (Settings → Modules); without it every one of them returns `moduleDisabled`. Each
checks what it is given before it writes, and a refusal changes nothing.

`db create PARENT NAME [--kind empty|task-board]` makes a database in a folder (`.` is the vault
root; the folder must exist and `NAME` must be free). `task-board` is the ready board of
[MCP](mcp.md#ready-databases-and-views) with Russian labels when the CLI language is Russian and
English labels otherwise. An unknown `--kind` is a usage error (exit 2). `db view add DB NAME [--layout table|board|list|gallery|chart] [--group NAME]`
adds a view (`table` by default); a group that is not a Select or Status property is `invalidGroup`
(exit 2) and an unknown one `propertyNotFound` (3). Both take `--dry-run`, print one line
(`name`, folder or layout, ID) and need the Databases module.

`db field add DB NAME --type TYPE [--option NAME]... [--dry-run]` adds a field to the schema. `TYPE` is
`text`, `number`, `checkbox`, `date`, `url`, `select`, `multi-select` or `status` (`multiSelect` works too;
anything else is `unsupportedProperty`, exit 1, and a missing `--type` a usage error). `--option`
(repeatable) gives a select, multi-select or status field its first options; a Status takes the first
as not started, the last as done and the others as in progress, like MCP `add_database_property`, which
runs the same code. A name the database already has (in any case) is `propertyExists` (exit 6). The
change is checked against the manifest revision read a moment before, so a change in between is
`revisionConflict`, not overwritten. The line is name, type and ID.

`db rename DB NAME` changes a database's title (MCP `rename_database`): the folder, the ID and the rows are
untouched. `db field rename DB PROPERTY NAME` changes a field's label (MCP `rename_database_property`):
the storage key and the values stay, so an old name that is also the key still finds the field. A taken
label (in any case) is refused and nothing is written. `db relation add DB TARGET_DB NAME INVERSE_NAME
[--single]` adds a relation field to `DB` and the matching `INVERSE_NAME` field to `TARGET_DB` in one
operation (MCP `create_database_relation`; `--single` is `maxItems: 1`). The three read the manifest
revisions a moment before, so a change in between is `revisionConflict`, and use `--json`, desktop
delegation and the Databases module like `db field add`. They have no `--dry-run`, like their MCP tools.

`db option add DB PROPERTY NAME [--color #RRGGBB] [--group notStarted|inProgress|done] [--dry-run]`
adds one option at the end of a select, multi-select or status field. Existing options, their IDs and
every stored value stay as they are. Without `--color` the least used colour of the app's palette is
chosen; `--group` is only for a Status option (`notStarted` by default). A name the property has (in any
case) is `optionExists` (exit 6), the former name of another option that rows still use is `optionNameInUse` (6), a bad colour or group `invalidValue` (2), and a property without options
`unsupportedProperty`. This is the only way to add an option from the terminal: `db set`, `db new --set`
and `prop set` still refuse a value that is not an option (`unknownOption`), so a typo never becomes an
option. An agent should add an option only when the person asked for it. MCP has the same
operation as `add_database_option`. When desktop Amby holds the vault, both run in the app; an Amby
older than this version cannot read the request and the command says so (`invalidArguments`).

Names are looked up in one place for the CLI, MCP and the AI panel. A database (`DB`) is its
ID, its title in any case, or its folder (`./Tasks` for the folder from the vault root, when
two databases share a title). A row (`ROW`) is its ID, its path, its title in any case, or its
short handle: the last 6 characters of its ID, which `rows` prints first and which a rename
keeps. A property (`NAME`) is its ID or name in any case. An option is its ID, name or former
name in any case and script. Several matches are an error that lists the candidates
(`ambiguousNote`, `ambiguousDatabase`, `ambiguousProperty`).

A database may also give its rows short keys such as `TASK-124`: add a text field named `Key`
(or `Ключ`, in any case; the first such field counts) and write the key into it
(`amby db field add Tasks Key --type text`, then `amby db new Tasks "Fix" --set "Key=TASK-124"`).
A row is then named by its key wherever a row is named by a title, handle or path
(`amby db set Tasks TASK-124 Status Done`, `db cat`, `db link`, the targets of a relation, MCP
`noteId`). The key is tried last, after path, title and handle: first exactly, then in any case; two
rows with the same key are `ambiguousNote` with their paths. Amby does not number the keys or check that they
are unique: that stays with the person or the agent that writes them.

- `list` prints each database's title, folder and ID. `show DB` prints its properties with
  their types and options; a relation's target is part of the `--json` output.
- `guide DB` prints instructions for an agent that works in the database: plain Markdown under 40
  lines, in English whatever the language of the names, which are quoted as they are. It is the text
  of "Copy instructions for an agent" in the app (one function in `amby-core`) and is meant to be
  pasted into a project's `AGENTS.md`. It is a read: nothing is written. The commands in it name the
  database by its ID and a row by `HANDLE` (so in a wrong vault every command fails with `notFound`, and no note of the
  same title elsewhere is reached; only `db new` takes a `"TITLE"`), and the vault only by its folder name (`--vault PATH` or `AMBY_VAULT` chooses it;
  no path of the machine is in the text). The workflow is the Status property that groups the first
  board view that groups by one, else the only Status property; its roles come from the groups of
  its options (first to do is the start, first in progress is working, the last in progress is
  review when it differs, the done group is never set by the agent). A role that does not exist drops
  its lines; a database without a workflow gets the general commands (`rows`, `set --if`, `append`,
  `new`). A name a shell or the `NAME=VALUE` grammar could misread (a quote, backtick, `$`, `\`,
  `%`, `!`, `=`, `:`, a leading `-` or space, a control character, over 60 characters, or one that
  another name equals in any case) is given by its ID in the commands. `--json` has `databaseId`,
  `name`, `path` and `text`. It takes no other option.
- `cat DB ROW` prints the text of a row's note and `append DB ROW [--file PATH] [--dry-run]` adds stdin
  or the file to its end. `ROW` is named as in `set` (ID, path, title, handle; the same refusals and
  candidates). They resolve the row to its path and ID once, then run the same code as `amby cat` and
  `amby append` (the retry after a conflict, the diff of `--dry-run`, `--json`, the exit codes), and
  the write is refused with `notFound` if the note at that path no longer has that ID. Use `--file`
  with a UTF-8 file: Windows PowerShell 5.1 pipes non-ASCII text to a program as `?`.
- `view DB ROW [--props] [--plain] [--mouse]` opens the same row note in the Markdown viewer. It uses
  the same row selection, interactive keys, formatted redirect and `--json`
  source output as `view NOTE`.
- `rows DB` prints one row per line: the handle, the title and then a `NAME=value` field for each
  filled cell, all tab-separated and escaped like the other commands (a list is `a, b`).
  `--where "NAME=VALUE"` and `--where "NAME!=VALUE"` filter, and every condition must hold; a
  multi-select repeated as `--where "Labels=a" --where "Labels=b"` needs both. A condition is split
  at its first `=` (at `!=` when the `!` comes right before it), so a value may contain `=`.
  A name with an `=` is given by its ID. `NAME=` with nothing after it means an empty cell and
  `NAME!=` a filled one. An option that does not exist is an error, not an empty list, and
  `!=` is refused for a multi-select and a relation. `--sort "NAME"` or `--sort "NAME:desc"`
  orders (by `title` too); options sort in their own order. `--limit N` is 50 by default and
  at most 1000; the command follows the pages itself. When more rows match, the text ends with a
  line starting with `#` that says so, and `--json` has `"truncated": true` with `totalCount`.
  `--json` returns `database`, `rows` (with `noteId`, `handle`, `title`, `path`, `revision`,
  `display` and `values`), `totalCount` and `truncated`.
- `new DB TITLE` writes the row and all its values as one file, so the row never exists half
  set. A value of `--set "NAME=VALUE"` is plain: an option name, a number, `true` or `false`, a
  date or text. A Multi-select repeats `--set` to add values; any other type must be given once.
  The database's default options and its default template apply, `--template NAME` picks a
  template by name (the exact name first, then any case; an unknown or ambiguous name lists the
  names), and `--set` wins over both. `--set "NAME="` leaves a cell empty, also where there is a
  default. A relation is not set here: the error points to `db link`. A bad value, an unknown
  property or template creates nothing. A title the database already has (trimmed, any case, any
  script) returns `rowExists` with the existing row's handle and path, so a retry after a lost
  answer does not make a second row; `--duplicate` creates another. The check and the creation
  happen under one hold of the vault, so six identical commands at once create one row. Unlike
  `new` for a note, the output is the new row's handle, title and values; `--json` has `path`,
  `noteId` and `revision` too.
  `--file PATH` reads UTF-8 Markdown from a path relative to the current folder. It fills
  the template's localized Description section or supplies the note body when there is no
  Description heading. `--dry-run` shows the supplied text without writing the row.
- `set DB ROW NAME [VALUE]...` changes one cell. No value clears it; several values are only for a
  multi-select. Without `--if` the command reads the cell first and writes only if it still holds
  what it read, so a change by someone else in between is `valueChanged`, never overwritten.
  `--if "OLD"` writes only when the cell holds `OLD` now, so two agents cannot both take one task;
  `--if ""` means an empty cell, and for a multi-select repeat it (`--if a --if b`, in any order).
  The refusal carries `property` and `current`. `--json` returns `from`, `to` and the row.
- `set DB ROW NAME --file PATH` takes one value from a UTF-8 file. For example,
  `amby db set Tasks "Fix the helmet" Details --file details.txt` stores multiline
  text without relying on the shell to pass it as an argument. An optional UTF-8 BOM
  is treated as an encoding marker. The value uses the usual property type and
  guards. The encoded mutation must fit within 32 KiB.
- `set ... --also "NAME=VALUE"` (repeatable) writes more plain values of the same row in the same single
  publication, all or nothing, under the same hold of the vault; a relation is `relationValue`, a property
  given twice `repeatedProperty`, a wrong option `unknownOption`. `--only-if "NAME=VALUE"` (repeatable,
  `NAME=` means an empty cell) on `set` and `append` adds guards on other cells of the row: unless every
  one holds now, the command is refused with `valueChanged` (the property and what it holds), an option
  that does not exist is `unknownOption`, and nothing is written. For `set` the guard is compared under
  the lease like `--if`; for `append` it is compared with the exact text the commit verifies, again on
  every retry. They are usage errors on any other command. Used together they bind a taken task to the
  agent that took it (`--also "Session=AGENT"`, then `--only-if "Session=AGENT"`): a catch for
  mistakes, not access control, since a command without `--only-if` is not checked and a person's
  plain change in the app is not limited. With either option the request is sent as the mutation kind
  `setDatabaseCells`, so an older desktop refuses it unread instead of ignoring a guard.
- `link DB ROW NAME [TARGET]...` replaces the targets of a relation, in both directions and with
  the same journal as the app. Each `TARGET` is a row of the related database. No target unlinks.
  A relation's maximum is respected (`tooManyRelationTargets`), and a row that changed since the
  command read it is `revisionConflict`, not forced.
- `delete DB ROW [--dry-run]` moves the row's note to the system trash. The
  command resolves the database and row before writing, then uses their IDs
  through the same checks as MCP. `--dry-run` lists the affected paths.
  `--json` returns `path`, `affectedPaths`, `destination` and `dryRun`.
  If the open desktop refuses the request as unreadable, the CLI reports its
  error and a compatibility hint. It sends the deletion only once.
- Every database write that MCP can preview takes `--dry-run`, and so does MCP: `db new` is
  `create_database_row` with `values`, `template`, `description`, `duplicate` and `dryRun`, `db set --also/--only-if` is
  `set_database_value` with `also`, `onlyIf` and `dryRun`, `db append --only-if` is `append_note` with
  `database` and `onlyIf`, `db guide` is `read_database_guide`, and `db create` and `db view add` are
  `create_database` and `create_database_view` with `dryRun` (see [MCP](mcp.md#database-values)).
- `--dry-run` (for `new`, `set`, `link`, `delete`, `field add` and `option add`) writes nothing, not even service files, and prints what
  would happen with the same refusals as the real run. Its `new` line has `-` instead of a handle.

A stored value the property cannot read completely (a list in a Status, `[1, 2]` or a repeated item in a Multi-select, a date mapping with a part that is not text, `1.50` in a Text, `three` in a Number, a mapping in a
Select) is never an empty cell. `rows` shows it as it is written. `set` without `--if` refuses it with
`unreadableValue` and the raw `current`; a plain value is replaced by naming it (`--if three`), and a
list or mapping is fixed in Amby. `--if ""` and MCP `expectedValue: null` never match it
(`valueChanged`). `prop set`, `bulk set` and MCP `set_property` on a database row still replace a plain
unreadable value but refuse an unreadable list or mapping with `unreadableValue`. A property whose name
is reserved (`amby-...`) or is not a header key cannot be written by `new` or `set`
(`unwritableProperty`); set it in Amby. A title that starts with `-` needs `--` before it:
`amby db new Tasks -- "-dash"`.

A Status that has options is never empty: clearing it (`db set ... Status` with no value, `--also "Status="`, `db new --set "Status="`, `prop set` or `prop delete` of it on a database row, `bulk` property edits) is refused with `statusRequired`, exit code 2, naming the property and the `default` option a row without a value reads as; nothing is written. A row without a stored Status reads as that default everywhere (`db rows`, `--where`, `--sort`, `--if`, `--only-if`) and its file is not rewritten. `db new` writes the default once when nothing else gives the value.

A refusal says what to do: `unknownOption` has `property` and `options` (an empty list means the property
has no options yet, and the text then says how to add one with `db option add`), `invalidTitle` (a row
title with `/ \ : * ? " < > |`, which a file name cannot hold) has `characters`, `propertyNotFound` has
`properties`, `unknownTemplate` and `ambiguousTemplate` have `templates`, `valueChanged` has
`property` and `current`, `rowExists` has `existing` (`noteId`, `handle`, `title`, `path`),
`ambiguousNote` and `ambiguousDatabase` have `candidates`. The same lines are on stderr in
readable text, in English or Russian; the first line ends with the stable code in brackets
(`The cell does not hold the value you expected, so nothing was written. ... [valueChanged]`), so what the guide and these
documents say about a code can be found. JSON and exit codes are unchanged, and no tool of Amby parses
this text. Put `--` before a value that starts with `-`.
Writes wait for the vault like the other commands ([Several commands at once](#several-commands-at-once)).

## Creative Workshop

Workshop commands require both the Creative and Databases modules. Use the exact IDs returned by
the matching read commands. All eight commands support `--json` with the usual CLI envelope around
the shared MCP result.

| Command                                                                                                        | Use                                                                                                                                                       |
| -------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `workshop list`                                                                                                | List workshops with IDs, paths and revisions.                                                                                                             |
| `workshop show WORKSHOP_ID`                                                                                    | Read a workshop, its current revision, its sections and its stories.                                                                                      |
| `workshop story show STORY_ID`                                                                                 | Read a story's database ID, ordered text level IDs, format IDs and property IDs.                                                                          |
| `workshop new PARENT NAME --operation-id ID`                                                                   | Create a workshop and its starter databases. Use `.` for the vault root or name an existing folder inside the vault.                                      |
| `workshop update WORKSHOP_ID --expected-revision REVISION --operation-id ID [--name NAME] [--tags JSON_ARRAY]` | Change the display name, replace the tags, or do both. Pass a JSON array of strings for tags, or `[]` to clear them.                                      |
| `workshop section add WORKSHOP_ID NAME --expected-revision REVISION --operation-id ID`                         | Create a custom section and its database.                                                                                                                 |
| `workshop story new WORKSHOP_ID TITLE --operation-id ID`                                                       | Create a story card and its text database.                                                                                                                |
| `workshop page new STORY_ID TITLE --level-id ID --order-key KEY [--parent-note-id ID] [--format-id ID]`        | Create a text page at a story level. The order key takes 1–64 ASCII letters or digits. An optional parent must be at a shallower level of the same story. |

Use the revision from `workshop show --json` or the latest write result for a guarded edit.
After a revision conflict, read the workshop again before changing the request. Each journaled
write takes an operation ID. Repeat the same request with the same ID to retrieve its saved result
and use a fresh ID when changing the request. Page creation returns a `noteId` for use as a parent
and takes effect immediately, so check the story's text database before repeating an unconfirmed
page creation. Workshop writes take effect when the command succeeds and currently have no
`--dry-run` option, matching the MCP tools. When desktop Amby holds the vault lease, the CLI
delegates the same mutation through [local IPC](cli-ipc.md).

## Links, orphans and note info

```sh
amby info 'Plan'
amby orphans --folder Projects
amby unresolved
```

`info` summarizes a note: path, ID, size, words, dates, tags, outgoing, incoming and
unresolved link counts, the number of properties, and attachments (with how many are
missing). `orphans` lists notes no other note links to. `unresolved` lists links to
notes that do not exist, with the note that holds each; a wiki embed of an existing
file is not unresolved. Both take `--folder` and `--limit`.

## Attachments

```sh
amby attachments 'Plan'
amby attachments read 'assets/agenda.txt'
amby attachments read 'assets/chart.png' --raw > chart.png
amby attach 'Plan' ~/Downloads/report.pdf
amby attach 'Plan' ~/Pictures/chart.png --name 'Q3 chart.png' --no-link
```

`attachments` lists the local files a note refers to: Markdown links and images
(resolved next to the note first, then from the vault root), including missing ones,
and wiki embeds of files that exist. External URLs are not attachments. Each entry has
a vault-relative path, a kind (`image`, `pdf`, `audio`, `video` or `file`), whether it
exists and its size.

`attachments read PATH [--raw]` reads one attachment by its path inside the vault (any visible folder,
`assets/` included) with the limits of MCP `read_attachment`: an image up to 10 MiB, another file up
to 128 KiB (`resultTooLarge`), and a Markdown note is `notAnAttachment` (use `cat`). A text file is
printed as text. Any other file is written as its exact bytes when stdout is a file or a pipe or with
`--raw`, and in an interactive terminal described in one line (path, MIME type, size, kind) so that
binary data never reaches the screen. `--json` returns `path`, `mimeType`, `size`, `kind` and the whole
file as base64 `data` (images too).

`attach` copies a file into the note's assets folder under a new random name, as the
editor does, and appends a link to the note (an image is embedded). It never replaces
a file, takes a history snapshot of the note, and leaves the source in place. `--name`
sets the display name and `--no-link` copies without editing the note. Files over
100 MB are refused.

## Bulk edits

```sh
amby bulk set status archived --tag 2025 --dry-run
amby bulk set status archived --tag 2025 --yes
amby bulk move Archive --folder Inbox --property status=done --yes
```

`bulk set NAME [VALUE]...` sets a property and `bulk move FOLDER` moves notes, with
link updates, for every note the filters find. The filters are those of `search`
(`--tag`, `--property`, `--folder`) plus `--query TEXT`; at least one is required. A
bulk edit needs `--dry-run` to list the notes or `--yes` to run, and touches at most
200 notes (`tooManyNotes` otherwise). Each note is changed on its own: a failed note
does not stop the others, and the result lists every note with its error. A note in the
folder that cannot be read (locked or damaged) may match the filter, so it is listed with
`unreadableNote`. The command then exits with code 8.

## Structural operations

```sh
amby rename 'Projects/Meeting.md' 'Planning' --dry-run
amby rename 'Projects/Meeting.md' 'Planning'
amby move 'Projects/Planning.md' 'Planning Notes'
amby archive 'Planning Notes/Planning.md'
amby archive list
amby restore 'Planning Notes/Planning.md'
amby delete 'Planning Notes/Old.md' --dry-run
amby delete 'Planning Notes/Old.md'
amby recover
```

`recover` and MCP `recover_operations` run the same function (the vault's lease, or the desktop when it
holds it); `--json` has `recovered`.

Rename takes a new stem for a file or a new name for a folder. Move takes an existing folder or `.` for the vault root.
Rename and move update affected links and include the sidecars of a note
bundle. A rewritten wikilink keeps the form it was written in: a link by name stays a
name (`[[Meeting]]` becomes `[[Planning]]`) when the new name means this note alone,
and a link by path gets the new path. When the name would be ambiguous, the full path
is written so the link keeps pointing at the same note. Archive moves an item and its contents into the vault archive. Restore
takes an archive-relative path and chooses a free name if the original location
is occupied. The text output names where the item really is: `archive` prints
`Projects/Plan.md → .amby/archive/Projects/Plan.md` and `restore` prints
`.amby/archive/Projects/Plan.md → Projects/Plan.md`. `--json` keeps `source` and `destination` as
identifiers (`restore` takes the archive-relative one).

When desktop Amby has the selected vault open, the CLI sends structural writes
to that app instance through a [local connection](cli-ipc.md) for the same
user and profile. If Amby holds the lease for a vault that is no longer active,
switch to that vault or close the app before running a structural write.

## Several commands at once

Several people, scripts and agents can work in one vault. A command that needs the
vault's lease (structural operations, `delete`, `prop`, `bulk`, database and workshop
tools) waits up to 10 seconds for the command before it, then returns `vaultBusy`.
`AMBY_LOCK_WAIT_MS` changes the wait; `0` does not wait. A bulk edit waits once, not
for every note. While the lease is taken, the CLI also asks the desktop, which may hold
it; a desktop with another vault open does not end the wait. A request whose answer was
lost is never sent again. If the desktop answers that it cannot read a request (`invalidArguments`, `desktopProtocolVersion`: an older Amby with another vault open), a `db set` (it always carries its guard, also with `--also` or `--only-if`) and a `db new` without `--duplicate` are asked again while the lease is taken, and nothing else is ([local protocol](cli-ipc.md#older-desktop)).

`append` adds its text again after a concurrent change, within the same time, because
nothing was published. `write` returns `revisionConflict`: it would replace text it was
not written against.

`delete` moves a note, bundle or folder to the operating system's trash, where it
can be restored. A note inside a bundle takes the whole bundle. `delete --dry-run`
lists the item and the notes it would remove. The CLI never deletes permanently: if
the system trash cannot take the item, nothing is removed and the command returns
`trashUnavailable`, so use `archive` instead.

`archive list` and `--dry-run` are read-only. A preview reports the proposed
destination and rewritten paths. An interrupted operation resumes before the
next structural write, through `amby recover`, or when the desktop opens the
vault. When delegated to the desktop, `amby recover` resumes the structural
journal. A note edited meanwhile keeps its text and gets the new links in it. If the
operation had not moved anything yet and cannot run, it is cancelled. If the recorded and
the current places of a file contradict each other, recovery keeps the files and the
journal and returns `recoveryRequired`. If the desktop connection
is lost after dispatch, the CLI returns `desktopRequestInterrupted`. Check the
vault before repeating the command.

## Scripts and agents

Every command takes `--json`, so scripts and agents with a shell can chain the CLI and
process results locally instead of sending each note through a model. For example,
tag every note that links to a missing note, or collect today's open questions:

```sh
amby --json unresolved | jq -r '.data.links[].source' | sort -u |
  while read -r note; do amby prop set "$note" review needed; done
amby --json search --tag question --folder Inbox | jq -r '.data.results[].path'
```

This gives an agent with a terminal the benefit of MCP "code mode": loops and filters
run in the shell, and only the result reaches the model. Writes keep their usual
safeguards (history snapshots, the write lock, desktop delegation), and `--dry-run`
previews them. For many notes at once prefer `bulk`, which checks each note and
reports every one.

## JSON and exit codes

`--json` emits one object on stdout. A success has `data`. An error has a stable
`error.code` and a list of relative `error.candidates` when the note is ambiguous.
Help returns its plain text in `data.usage` and gives the selected group or
command in `data.command` when applicable.

Parser refusals use exit code 2 and `error.code: "usage"`. The error includes
`reason` (for example `missingFlagValue`, `duplicateFlag`, or `wrongArity`),
`command`, and the invocation to get `help`. It includes the offending `flag`
or command `word` when applicable, plus a `suggestion` for a close typo.
`unknownOption` also has `error.property` and `error.options`; the other [database](#databases) refusals have the detail they list.

```json
{
  "schemaVersion": 1,
  "ok": false,
  "error": { "code": "ambiguousNote", "candidates": ["A/Meeting.md", "B/Meeting.md"] }
}
```

| Exit | Meaning                                                                   |
| ---- | ------------------------------------------------------------------------- |
| 0    | Success                                                                   |
| 1    | Read, preferences, desktop dispatch or output failure                     |
| 2    | Invalid invocation, missing vault or a value that does not fit            |
| 3    | Vault, note, row, database, template, property, heading or text absent    |
| 4    | More than one note, row, database, template, key, heading or text matches |
| 5    | The requested path is outside the visible vault                           |
| 6    | Path collision, existing row title, changed value or conflicting edit     |
| 7    | Vault is busy or automatic recovery could not finish                      |
| 8    | A bulk edit ran, but some notes failed                                    |

Without `--json`, `cat` emits the original UTF-8 bytes, including the BOM, line
endings and any final newline. Other commands emit human-readable text.

### CLI language

Terminal help, errors and viewer hints support English and Russian. The CLI
uses the first available source in this order.

1. The global `--lang en|ru` option, for example `amby --lang ru --help`.
2. The `AMBY_LANG` environment variable set to `en` or `ru`.
3. Session overrides `LC_ALL` then `LC_MESSAGES`.
4. The desktop interface preference `prefs.language` in the app-data
   `settings.json`.
5. The `LANG` environment variable.
6. On Windows, the user interface language, then the regional locale if the
   interface language is unsupported.
7. English.

Empty POSIX locale variables are skipped. A non-empty POSIX locale such as `C`
or `de_DE` selects English. An invalid `AMBY_LANG` or an unavailable desktop
preference lets resolution continue. CLI language selection never writes
desktop settings.

## Parity

The CLI and MCP offer the same capabilities. Most logic is shared in `amby-core`,
but the surfaces are declared separately, so a table keeps them in step:
`crates/amby-cli/src/parity.rs` maps every CLI command and capability flag to the
MCP tool (or tool argument) that provides it, for example `section --append` to
`edit_section.append`. A unit test (`cargo test -p amby-cli parity`) compares the
table with the real command metadata in `help.rs` and with what `tools/list`
returns to a session with a vault-wide write grant, and fails with the row to add.

Every new command, flag or tool goes to both surfaces, or into the table as an
exception with a reason (a terminal viewer, a prompt, a protocol feature), or as a
known gap that should be closed later. Never leave it unlisted. The same rule is in
the [MCP contract](mcp.md#parity).

The desktop AI panel is a third surface of the same table: every MCP tool must be a panel
read or write proposal, or a row of `ai_tools::PANEL_EXCEPTIONS` with its reason, and a new
write tool needs a row in `ai_proposals/tool.rs` `POLICIES` (its approval kind and scope).
`cargo test -p amby-cli parity` fails on an unlisted asymmetry.

## MCP

**Settings → General → Command line** shows Claude Code, Codex, Cursor and
Antigravity as a row of tiles and connects the open vault to each in one step. Each
client has its own access: read only, or with edits for the whole vault (the
Editing switch; changing it on a connected client connects it again). Amby asks
Claude Code, Codex and Antigravity through their own `mcp add` / `mcp remove`
commands (Claude Code in user scope, Antigravity through `agy`) and Cursor through
its install link, which Cursor confirms; it never edits their configuration files
itself. Cursor servers are removed in Cursor's settings.

To configure a client by hand, add a local stdio MCP server with command `amby` and arguments
`["--vault", "/path/to/vault", "mcp"]`. For example, a client configuration
with an `mcpServers` object can use:

```json
{
  "mcpServers": {
    "amby": {
      "command": "/absolute/path/to/amby",
      "args": ["--vault", "/path/to/vault", "mcp"]
    }
  }
}
```

Use the absolute bundled executable path as `command` if `amby` is outside PATH.
For an AppImage, use its path as `command` and put `--amby-cli` first in `args`.

The stdio server exposes read tools for notes, tags, properties, the archive,
databases and workshops, and lists notes as resources. Add `--allow-write=Projects/` after `mcp` for a folder grant or
`--allow-write` for the visible vault. The [MCP tool contract](mcp.md) lists
arguments, previews, revisions, grants and error codes. Complex mutations
reuse the desktop's local IPC connection when Amby owns the vault lease.
