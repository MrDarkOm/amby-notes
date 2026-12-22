# The Amby command line (`amby`) and MCP

> Language: **English** · [Русский](cli.ru.md)
>
> This is the friendly guide. The exact rules (every flag, JSON field and error code) live in the
> [CLI contract](../cli.md), the [MCP tool contract](../mcp.md) and the [local IPC contract](../cli-ipc.md).

`amby` is a command-line tool that ships with the Amby desktop app. It reads and edits the same
Markdown vault as the app, but from a terminal: you can search notes, create and patch them, change
properties, work with databases, and script all of it. The same program can also run as an
[MCP server](#7-use-amby-from-an-ai-assistant-mcp), so an AI assistant can read (and, if you allow it,
edit) your notes.

Use the app when you want to write and browse. Use `amby` when you want to automate something,
change many notes at once, work over SSH, or give an assistant controlled access to your vault.

**Contents**

1. [Install and check that it works](#1-install-and-check-that-it-works)
2. [Choose a vault and stay safe](#2-choose-a-vault-and-stay-safe)
3. [Five-minute tour](#3-five-minute-tour)
4. [Everyday tasks](#4-everyday-tasks)
5. [Scripting](#5-scripting)
6. [CLI language](#6-cli-language)
7. [Use Amby from an AI assistant (MCP)](#7-use-amby-from-an-ai-assistant-mcp)
8. [Troubleshooting and FAQ](#8-troubleshooting-and-faq)
9. [Command cheat sheet](#9-command-cheat-sheet)

The examples below were run against a small throw-away vault with notes such as "Project Alpha",
"Meeting notes" and "Reading list". Long output is trimmed with `…`. Your output will differ in
names and IDs.

---

## 1. Install and check that it works

The desktop installer already includes `amby`. You only need to make the terminal find it.

### The easy way (all systems)

Open **Settings → General → Command line** in Amby and press **Set up** next to "The amby command in the
terminal". Then open a **new** terminal window.

- **macOS and Linux:** Amby links its CLI as `~/.local/bin/amby`. If your shell does not search that
  folder yet, Amby adds one clearly marked line to `~/.zprofile` (zsh), `~/.bash_profile` or
  `~/.profile` (bash). Other shells get the link and a note to add the folder yourself. A different
  program already named `amby` there is never replaced.
- **Windows:** Amby adds the folder of the installed app to your user `Path`.
- **Remove** in the same place deletes the link and exactly the lines Amby added.

### Check it

```sh
amby --version
```

```text
amby 0.1.10
```

```sh
amby --help
```

### Without the Settings button

| System  | How to run it                                                                                                                                                     |
| ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| macOS   | `/Applications/Amby.app/Contents/MacOS/amby --version`. Link it onto your PATH, for example `ln -s /Applications/Amby.app/Contents/MacOS/amby ~/.local/bin/amby`. |
| Windows | Run `amby.exe` from the folder that contains the installed Amby executable, or add that folder to your user `Path`.                                               |
| Linux   | Packages that install executables include `amby`. With an AppImage, run `./Amby.AppImage --amby-cli --help`; everything after `--amby-cli` goes to the CLI.       |

### Shell completions

Tab completion for commands and flags:

```sh
# zsh: add to ~/.zshrc
eval "$(amby completions zsh)"

# bash: add to ~/.bashrc
eval "$(amby completions bash)"

# fish
amby completions fish > ~/.config/fish/completions/amby.fish
```

```powershell
# PowerShell 5.1 and 7+: add to your $PROFILE
amby completions powershell | Out-String | Invoke-Expression
```

`completions` does not need a vault.

### Built-in help

`amby --help` lists everything. Each command has its own help with options and examples:

```sh
amby search --help
amby db --help
amby help db set
```

---

## 2. Choose a vault and stay safe

### Which vault does `amby` use?

The first match wins:

1. `--vault PATH` on the command line.
2. The `AMBY_VAULT` environment variable.
3. The default you set with `amby vault use PATH`.
4. The vault you last opened in the desktop app.

```sh
amby --vault ~/Notes ls              # one-off
export AMBY_VAULT=~/Notes            # for this shell session
amby vault use ~/Notes               # remembered for every later call
```

```sh
amby vault list      # vaults known to Amby, * marks the selected one
amby vault current   # just the path, handy in scripts
```

```text
* /Users/anna/Notes
```

`amby doctor` shows which vault was picked and why, plus whether the desktop app is running:

```sh
amby doctor
```

```text
Vault	/Users/anna/Notes
Selection source	--vault
Desktop	unreachable
Desktop protocol	unknown
Vault lease	unknown
Index snapshot	disk fallback
Pending structural recovery	no
Databases	enabled
Templates	enabled
Daily notes	disabled
Supernotes	enabled
Creative	disabled
```

`doctor` only looks; it changes nothing. "Unreachable" simply means the desktop app is not running,
which is fine.

> If no vault can be found you get `Choose a vault with --vault, AMBY_VAULT or amby vault use.`
> (`vaultRequired`, exit code 2).

### How notes are named on the command line

Wherever a command takes `NOTE`, you can give:

- a vault-relative path: `Projects/Alpha.md` (the most precise) or `Projects/Alpha` (the `.md` may be left out),
- the note's title: `"Project Alpha"` (the `amby-id`, the first `# heading`, or the file name),
- the note's `amby-id`.

If two notes share a title you get an `ambiguousNote` error that lists the candidates; use the path
to pick one. Quote names that contain spaces.

> `amby cat Projects/Alpha`, `amby cat Projects/Alpha.md` and `amby cat "Project Alpha"` all read the same
> note. An exact path always wins; the path without `.md` is tried next, then titles and IDs.

### What reads, what writes

| Safe, read-only                                                                                                                                                                                                                         | Writes to the vault                                                                                                                                                                                                                         |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ls`, `cat`, `view`, `outline`, `section`, `search`, `info`, `links`, `backlinks`, `tags`, `orphans`, `unresolved`, `attachments`, `templates`, `history list/show`, `doctor`, `db list/show/rows/cat/guide`, `archive list`, `vault …` | `new`, `append`, `write`, `edit`, `patch`, `daily`, `prop set/style/rename/order/delete`, `bulk`, `rename`, `move`, `archive`, `restore`, `delete`, `recover`, `attach`, `history restore`, `db new/set/append/link/delete/create/view add` |

### Safety nets

- **Previews.** Almost every writing command takes `--dry-run`, which prints what would happen and
  changes nothing. `bulk` requires either `--dry-run` or `--yes`.
- **History.** Changing a note's text with `write`, `append`, `edit`, `patch` or `daily append` first
  keeps the old text as a version (reason `cli-edit`), even when automatic history is off. Property
  edits keep a version when the vault's history is on. Look at versions with `amby history list`
  and [put one back](#versions-and-history).
- **Trash, not erasure.** `delete` moves things to your system trash. It never deletes permanently; if
  the trash is unavailable, nothing is removed. `archive` is the other restorable option.
- **Your formatting survives.** Edits keep frontmatter you did not touch, other apps' metadata, the
  BOM and the line endings of the note.
- **Conflicts are refused, not overwritten.** If a note changed between reading and writing,
  `write` and database edits stop with a conflict (exit code 6) instead of overwriting.
- **Atomic writes.** Files are written so a crash cannot leave half a note.

### Using the CLI while the app is open

Both can run at the same time.

- Reading always works.
- If you change a note from the CLI while the app has it open, the app sees an external change. If you
  had unsaved edits there, Amby's normal conflict handling protects them.
- When the app holds the vault, structural writes (rename, move, archive, restore, delete, recover,
  some database and property edits) are handed to the running app over a private local connection, so
  the two never fight.
- Commands that need exclusive access wait up to 10 seconds for another command to finish, then stop
  with `vaultBusy` (exit code 7). `AMBY_LOCK_WAIT_MS=30000` waits longer; `0` does not wait.

> **First time in a vault:** property edits need the vault to have been opened in the desktop app
> once (it prepares Amby's property settings). Until then `amby prop set` answers `Open this vault in
Amby once to enable property edits.` Reading properties works at once.

---

## 3. Five-minute tour

Pick your vault once, then try a handful of commands.

```sh
export AMBY_VAULT=~/Notes
```

**Look around**

```sh
amby ls
```

```text
Inbox/
Projects/
Reading/
Templates/
```

```sh
amby ls Projects
```

```text
Alpha.md
Meeting notes.md
```

**Read a note**

```sh
amby cat "Meeting notes"
```

```text
---
status: paused
tags: [work]
---
# Meeting notes

Agenda for [[Project Alpha]].

## Decisions

- Ship the beta in March
…
```

`cat` prints the file exactly as it is on disk. For a nicely formatted view, use `amby view "Meeting
notes"` (scrollable in a terminal; press `q` to leave).

**Search**

```sh
amby search alpha
```

```text
Projects/Alpha.md	Project Alpha
Projects/Meeting notes.md	Meeting notes
```

**See what a note connects to**

```sh
amby backlinks "Project Alpha"
```

```text
Projects/Meeting notes.md
```

**Add something**

```sh
printf -- '- Follow up with Ann\n' | amby append "Meeting notes"
```

```text
Projects/Meeting notes.md
```

**Create a note**

```sh
printf '# Standup\n\nNothing yet.\n' | amby new Inbox/Standup
```

```text
Inbox/Standup.md
```

**Preview a change before you make it**

```sh
amby patch Standup --old "Nothing yet" --new "All quiet" --dry-run
```

**Check your work in the app, or list versions**

```sh
amby history list Standup
```

```text
01M91BDCR7N735KXZZ501KXW2M	1796415599367	cli-edit	68
```

(The columns are version ID, time, reason and size. In a terminal the time is shown as a readable
local date.)

---

## 4. Everyday tasks

### Read and search notes

**List, read, view**

```sh
amby ls Projects                 # folder contents (folders end with /)
amby cat "Project Alpha"         # raw Markdown, byte for byte
amby view "Project Alpha"        # formatted, scrollable viewer
amby view "Project Alpha" --props --plain   # print formatted, with frontmatter on top
```

In the viewer: arrow keys or `j`/`k` scroll, `Space`/`b` page, `g`/`G` jump to start/end, `/` searches
(then `n`/`N` for next/previous), `q` or Esc leaves. Add `--mouse` for wheel scrolling (it stops the
terminal from selecting text, so it is off by default).

**Only the part you need**

```sh
amby outline "Project Alpha"
```

```text
7	# Project Alpha
11	## Plan
16	## Risks
```

(The number is the line in the file.)

```sh
amby section "Project Alpha" Plan
```

```text
## Plan

- Draft the spec
- Review with the team #work/review
```

A heading that occurs twice needs `--occurrence 2`; otherwise you get `headingNotUnique`.

**Pipe a section into the viewer**

```sh
amby section "Project Alpha" Risks | amby view -
```

**Search**

`search` takes optional text plus filters; every filter must match.

```sh
amby search "release"                                  # text in names and content
amby search --tag work                                 # also matches nested tags like work/review
amby search --tag work --property status=active        # property equals a value (or list item)
amby search --property reviewed                        # the property exists at all
amby search --folder Projects --limit 5
```

```text
Projects/Alpha.md	Project Alpha
```

Names and values ignore case, in every script. Output is path, a tab, then the title. The default
limit is 50.

**Details about one note**

```sh
amby info "Project Alpha"
```

```text
Projects/Alpha.md
id	01M91000000000000000000001
size	321
words	29
tags	alpha, work, work/review
links	2 out, 1 in, 1 unresolved
properties	5
attachments	0 (0 missing)
```

**Pitfalls**

- `amby search` with nothing to search for is an error: give a query or a filter.
- A value that starts with `--` must be attached: `--tag=--work`.
- Piped or redirected output is plain tab-separated text, with odd characters escaped. In a terminal
  it is aligned and readable.

### Create and edit notes

The text of `new`, `append` and `write` comes from standard input or from `--file`.

**New note**

```sh
printf '# Meeting notes\n\nAgenda.\n' | amby new Projects/Kickoff
```

```text
Projects/Kickoff.md
```

The folder must already exist. `new` adds `.md`, gives the note a fresh `amby-id`, and refuses to
replace an existing file (`alreadyExists`).

**Add to the end**

```sh
printf 'Decisions\n' | amby append "Kickoff"
amby append "Kickoff" --file notes-from-call.md
```

**Replace the whole body**

```sh
amby write "Standup" --file new-body.md --dry-run
```

```diff
--- Inbox/Standup.md
+++ Inbox/Standup.md
@@ -3,5 +3,4 @@
 ---
 # Standup

-Nothing yet.
-Follow up with Ann
+Rewritten.
```

```sh
amby write "Standup" --file new-body.md
```

`write` replaces only the body. Give it text without a frontmatter header; the note's existing header
and BOM stay byte for byte.

**Change one fragment**

```sh
amby patch "Standup" --old "Rewritten" --new "Final"
amby patch "Standup" --old "TODO" --new "DONE" --all      # every occurrence
amby patch "Standup" --old "draft " --new=                # an empty --new= deletes the match
```

`patch` replaces an exact piece of the body (never frontmatter). If the text is not there you get
`textNotFound` (exit 3); if it appears several times without `--all`, `textNotUnique` (exit 4).

**Edit one section by its heading**

`section` also edits. You name the heading instead of copying the exact text:

```sh
amby section "Release" "Acceptance criteria" --check 2 --dry-run
```

```diff
--- Projects/Release.md
+++ Projects/Release.md
@@ -6,7 +6,7 @@
 ## Acceptance criteria

 - [ ] Draft the spec
-- [ ] Review with the team
+- [x] Review with the team
 - [ ] Ship it

 ## Notes
```

```sh
amby section "Release" "Acceptance criteria" --check 2             # tick the 2nd checklist item
amby section "Release" "Acceptance criteria" --uncheck 2           # untick it
amby section "Release" Notes --append "- Called the supplier"      # add after the last line of the section
amby section "Release" Notes --replace - --file notes.md           # replace the body (text from a file; without --file, from stdin)
```

```text
Projects/Release.md
```

- Items are counted from 1 within the section (nested items count, code blocks do not). Asking for an item
  the section does not have is `itemNotFound` (exit 3); a missing heading is `headingNotFound` and a repeated
  one needs `--occurrence N`.
- A section runs to the next heading of the same or a higher level, subsections included.
- Only the changed bytes are written: the header, the BOM, other sections and the line endings stay as
  they were, and a version is kept in history like for `patch`. Use one of `--append`, `--replace` or
  `--check`/`--uncheck` at a time.

**Edit in your editor**

```sh
amby edit "Standup"
```

Opens the body in `$VISUAL` (or `$EDITOR`). Nothing is written if you quit without changes or the
editor exits with an error.

**Pitfalls**

- `write` needs the body, not a whole file with `---` header. Use `patch` or `prop set` for header
  changes.
- Windows PowerShell 5.1 turns non-English text piped to a program into `?`. Use `--file` with a UTF-8
  file instead, or PowerShell 7.
- If someone else changed the note meanwhile, `write` returns `revisionConflict` (exit 6): read it
  again and retry. `append` retries by itself.

### Modules

Run `amby modules` to check the switches in the workspace's active preset.

```text
Workspace modules — Notes
> [x] Databases          Table views for notes and their properties.
  [ ] Creative Studio    (needs Databases)
  [x] Templates
  [x] Bundles
  [ ] Daily notes
↑↓ move · Space toggle · Enter review · Esc cancel
```

Use ↑/↓ or j/k to move, Space to toggle, and Enter to review. Press Enter
again to save, or Esc or q to cancel. If you have the workspace open in
Amby, Settings and the panels update as well.

```sh
amby modules --json
amby modules enable creative daily --dry-run --json
amby modules enable creative daily
amby modules disable databases --with-dependents
```

Creative Studio also switches on Databases. To switch Databases off while
Creative Studio is on, include Creative Studio or use `--with-dependents`.
Both localized names and IDs work, for example `"Daily notes"`, `daily`
or `amby.daily`.

### Templates and daily notes

Templates are ordinary notes in your templates folder (`Templates/` unless you changed it). Both
features are workspace modules; if one is off you get `moduleDisabled` and a hint to turn it on in
**Settings → Modules**. Daily notes are off by default.

```sh
amby templates
```

```text
Meeting
```

```sh
amby new Projects/Kickoff --template Meeting
amby cat Kickoff
```

```text
---
amby-id: 01M91BD4M4091TQSEQF35KEVJS
status: draft
---
# Kickoff

Date: 2026-12-04 22:19

## Agenda
```

`{{title}}`, `{{date}}` (`YYYY-MM-DD`) and `{{time}}` (`HH:MM`) are filled in; the template itself is
never changed.

**Daily notes**

```sh
amby daily                         # open or create today's note, print its path
```

```text
Daily/2026-12-04.md
```

```sh
amby daily --date 2026-11-20       # another day
printf -- '- Called the supplier\n' | amby daily append
amby daily --dry-run
```

`daily append` creates the note first if needed. Flags `--template` and `--folder` override the module
settings.

### Properties

Properties are the `key: value` lines in a note's frontmatter. The CLI edits only the line you name.

```sh
amby prop list "Project Alpha"
```

```text
status	select	paused
people	list	Ann, Bob, Carol
tags	list	work, alpha
due	date	2026-12-31
```

Columns: name, type, value.

```sh
amby prop set "Project Alpha" status paused          # set / create
amby prop set "Project Alpha" priority 3 --type number
amby prop set "Project Alpha" due 2026-12-31 --type date
amby prop set "Project Alpha" people Ann Bob Carol    # several values make a list
amby prop set "Project Alpha" due                     # no value clears it
amby prop rename "Project Alpha" priority urgency
amby prop order "Project Alpha" status people         # these two first
amby prop delete "Project Alpha" urgency
```

Types: `text`, `number`, `checkbox`, `date`, `select`, `list`, `url`.

`prop style` changes how a property looks (type, icon, options) without touching the note's header:

```sh
amby prop style "Project Alpha" status --type select \
  --settings '{"options":["active","paused","done"],"default":"active","colors":{"done":"green"}}'
```

**Pitfalls**

- A value that starts with `-` needs `--` first: `amby prop set Meeting delta -- -5`.
- `rename`, `order` and `style` need the note to have an `amby-id` (notes the app has opened do; notes
  made by `amby new` do too). Value edits work without one.
- On a row of a [database](#databases), a property takes only values it accepts (an unknown option is
  `unknownOption` and lists the valid ones).

### Tags, links and orphans

```sh
amby tags
```

```text
#alpha	1
#books	1
#work	2
#work/review	1
```

```sh
amby links "Project Alpha"        # what this note links to
amby backlinks "Project Alpha"    # who links here
amby unresolved                   # links pointing at notes that do not exist
amby orphans --folder Inbox       # notes nobody links to
```

```text
Projects/Alpha.md	[[Budget]]
```

`orphans` and `unresolved` take `--folder` and `--limit`. Tags are the `tags` property plus inline
`#tags`.

A common clean-up: find notes with broken links and mark them (see [Scripting](#5-scripting)).

### Attachments

```sh
amby attachments "Reading list"                # files the note refers to
amby attachments read assets/agenda.txt        # print one attachment by its path
amby attach "Reading list" ~/Downloads/report.pdf
amby attach "Reading list" ~/Pictures/chart.png --name "Q3 chart.png" --no-link
```

```text
assets/file_01M91BEHBPXEP69HT0ETMMA765.txt
```

```text
Agenda
- budget
```

`attachments read PATH` prints a text file as text. A binary file (a PDF, an image) is written as its
exact bytes when you redirect the output (`amby attachments read assets/chart.png > chart.png`) or pass
`--raw`; in a terminal it prints one line (path, type, size, kind) instead of filling the screen. An
image may be up to 10 MiB and any other file up to 128 KiB. `--json` returns the file as base64.

`attach` copies the file into the vault's assets folder under a new unique name, appends a link
(images are embedded) and leaves the original where it is. `--no-link` copies only. Files over 100 MB
are refused.

### Databases

A database is a folder of notes ("rows") with typed properties. The `amby db` commands need the
Databases module (on by default in the Standard workspace).

**Create a database** (an empty one, or a ready task board):

```sh
amby db create . Tasks --kind task-board --dry-run
amby db create . Tasks --kind task-board
```

```text
Tasks	Tasks	01M91BEQ9CPJJBN5QT4AWGB75B
```

(`.` is the vault root; columns are title, folder, ID. A dry run prints `-` instead of the ID.)

**Inspect**

```sh
amby db list
amby db show Tasks
```

```text
Tasks	Tasks
Status	status	To Do, In Progress, Review, Done
Assignee	select	Agent, Owner
Labels	multiSelect
Depends on	relation
Blocks	relation
Session	text
```

You can name a database by its ID, its title (any case) or its folder (`./Tasks`).

**Add and read rows**

```sh
amby db new Tasks "Fix login bug" --set "Status=In Progress" --set "Assignee=Agent"
amby db new Tasks "Write the spec"
amby db rows Tasks
```

```text
4c956b	Fix login bug	Assignee=Agent	Status=In Progress
szzeed	Write the spec	Status=To Do
```

The first column is the row's short **handle**. You can name a row by handle, title, path or ID.

Filter and sort:

```sh
amby db rows Tasks --where "Status!=Done" --sort "title:desc" --limit 100
amby db rows Tasks --where "Status=In Progress"
```

Every `--where` must hold. A misspelled option is an error that lists the valid ones, not an empty
result.

**Change a cell, safely**

```sh
amby db set Tasks "Write the spec" Status "In Progress" --if "To Do"
```

```text
szzeed	Write the spec	Status=In Progress
```

`--if "To Do"` means "only if it is still To Do". Run it twice and the second call is refused:

```text
The cell does not hold the value you expected, so nothing was written. Its current value is shown below; read the row again with amby db rows and decide whether to repeat the change. [valueChanged]
  Status is now: In Progress
```

The exit code is 6. This is how two people (or two agents) avoid taking the same task. Without `--if`,
`db set` still refuses to overwrite a cell someone changed after it was read.

To take a task for an agent in one step, write the agent's name in the same write and check it later:

```sh
amby db set Tasks "Write the spec" Status Review --if "In Progress" --also "Session=agent-7" --dry-run
amby db set Tasks "Write the spec" Status Review --if "In Progress" --also "Session=agent-7"
amby db set Tasks "Write the spec" Status Done --if Review --only-if "Session=agent-9"
```

```text
54c6j9	Write the spec	Session=agent-7	Status=Review
The cell does not hold the value you expected, so nothing was written. ... [valueChanged]
  Session is now: agent-7
```

`--also` writes more cells of the same row in the same single write (all or nothing); `--only-if`
refuses the change unless other cells hold the values you name (`db append` takes it too). The MCP
tools `set_database_value` (`also`, `onlyIf`, `dryRun`) and `append_note` (`database`, `onlyIf`) do the
same.

More cell edits:

```sh
amby db set Tasks "Write the spec" Labels bug docs     # several values, only for a multi-select (the options must exist)
amby db set Tasks "Write the spec" Session             # no value clears the cell
amby db set Tasks "Write the spec" Details --file details.txt   # long or multi-line text
```

**Add a field and an option**

A database's fields (properties) can be added from the terminal too:

```sh
amby db field add Tasks Estimate --type number
amby db field add Tasks Area --type select --option Web --option API --dry-run
```

```text
Estimate	number	01M91DXGBFHAXW2G4B8MPT2PJK
```

To rename a field's label, or the database's own title, and to relate two databases:

```sh
amby db field rename Tasks Estimate "Story points"
amby db rename Tasks Backlog
amby db relation add Backlog Epics Epic Backlog --single
```

```text
Story points	01M91NBJPX850NH36KVGXBJVSM
Backlog	Tasks	01M91NBJPM8V0V0P8ZPZA6TWVF
Epic	01M91NBKE008VPRRG181AZ40GN	01M91NBKEH0EF91TE4XX1C4GD1
```

A field rename keeps the stored values; a database rename keeps its folder and ID (the examples after
this one still call the database Tasks). `db relation add
DB TARGET NAME INVERSE` creates the relation field in `DB` and its pair in `TARGET`; `--single` lets it
hold one row. Link rows with `db link`.

Types: `text`, `number`, `checkbox`, `date`, `url`, `select`, `multi-select`, `status`. A name the
database already has is `propertyExists` (exit 6). A value that is not an option is still refused, so a
typo never becomes an option. When you do want a new option, add it explicitly:

```sh
amby db new Tasks "Style the page" --set "Area=Web"
```

```text
This property has no options yet. Add one with: amby db option add DATABASE PROPERTY NAME [unknownOption]
```

```sh
amby db option add Tasks Area Web --dry-run
amby db option add Tasks Area Web --color "#22c55e"
amby db option add Tasks Status Blocked --group inProgress     # a Status option takes a group
```

```text
Area	Web	#22c55e
```

Without `--color` the least used colour of the palette is chosen. Adding an option that exists is
`optionExists`, and a former name of another option that rows still use is `optionNameInUse`; the stored values of rows and the other options are not touched.

**Name a row by a short key (`TASK-124`)**

Amby does not number rows, but a database can carry its own keys. Add a text field called `Key` (or
`Ключ`) and fill it in; its value then names the row in every command, next to the title, handle and path:

```sh
amby db field add Tasks Key --type text
amby db new Tasks "Fix login bug" --set "Key=TASK-1"
amby db set Tasks TASK-1 Status Done
amby db link Tasks TASK-3 "Depends on" TASK-2
```

```text
fk0egs	Fix login bug	Status=Done
```

The key is matched exactly first, then in any case. Two rows with the same key give `ambiguousNote` and
a list of their paths, so keep them unique.

**Relations**

```sh
amby db link Tasks "Release notes" "Depends on" "Write the spec"
amby db rows Tasks
```

```text
4c956b	Fix login bug	Assignee=Agent	Status=In Progress
j2vap9	Release notes	Depends on=Write the spec	Status=To Do
szzeed	Write the spec	Blocks=Release notes	Status=In Progress
```

The other side (`Blocks`) is filled automatically. `db link` with no target removes the links. If a
linked task is archived later, the relation still shows its title.

**The row's note text**

```sh
amby db cat Tasks "Write the spec"
printf -- '- drafted outline\n' | amby db append Tasks "Write the spec"
amby db view Tasks "Write the spec"
```

**Views and cleaning up**

```sh
amby db view add Tasks "By person" --layout board --group Assignee
amby db delete Tasks "Release notes" --dry-run
```

```text
Would move to the system trash: Tasks/Release notes.md
  Tasks/Release notes.md
```

Layouts: `table`, `board`, `list`, `gallery`, `chart`.

**Instructions for an assistant**

```sh
amby db guide Tasks
```

prints a short Markdown guide (which commands to use, how to take a task safely) that you can paste
into a project's `AGENTS.md`.

**Pitfalls**

- A new row whose title already exists is refused with `rowExists` and shows the existing row; add
  `--duplicate` if you really want another.
- Options (including those of a multi-select such as Labels) must already exist; `db set` and
  `db new --set` never invent options. Add one with `amby db option add`.
- A row title becomes a file name, so `/ \ : * ? " < > |` are refused with `invalidTitle`, which names the
  characters it found. Use a dash instead: `"Fix - login bug"`.
- A Status property is never empty; clearing it is refused with `statusRequired`.
- A title that starts with `-` needs `--`: `amby db new Tasks -- "-dash"`.

### Creative Workshop

Enable Creative and Databases in Amby's module settings and select your vault. This shell example uses
`jq` to carry the IDs and revisions from one command to the next.

```sh
amby workshop new . World --operation-id world
WORKSHOP=$(amby workshop list --json | jq -er '.data.workshops[0].workshopId')
REVISION=$(amby workshop show "$WORKSHOP" --json | jq -er '.data.workshop.revision')
REVISION=$(amby workshop update "$WORKSHOP" --name Worldbuilding --tags '["draft"]' \
  --expected-revision "$REVISION" --operation-id details --json | jq -er '.data.revision')
amby workshop section add "$WORKSHOP" Research \
  --expected-revision "$REVISION" --operation-id research
STORY=$(amby workshop story new "$WORKSHOP" Beginning --operation-id beginning --json |
  jq -er '.data.storyId')
amby workshop show "$WORKSHOP"
amby workshop story show "$STORY"
LEVEL=$(amby workshop story show "$STORY" --json | jq -er '.data.text.levels[0].id')
amby workshop page new "$STORY" Opening --level-id "$LEVEL" --order-key a0
```

`workshop show` lists the sections and stories. `workshop story show` lists text levels in order
and gives you the format IDs. For a child page, choose a deeper `--level-id` and pass the parent
page's `noteId` as `--parent-note-id`. To clear the tags, use `--tags '[]'`.
Use a fresh operation ID for each new request and reuse it only to retry the same journaled write.
See [all Workshop commands](../cli.md#creative-workshop) for the available options.

### Bulk edits

`bulk` changes every note a filter finds. Filters are the same as `search` (`--tag`, `--property`,
`--folder`, plus `--query TEXT`); you need at least one. It requires `--dry-run` (list them) or `--yes`
(do it), and touches at most 200 notes.

```sh
amby bulk set reviewed yes --tag work --dry-run
```

```text
Projects/Alpha.md
Inbox/Planning.md
```

```sh
amby bulk set reviewed yes --tag work --yes
amby bulk move Archive --folder Inbox --property status=done --yes
```

Each note is handled separately. If some fail, the rest still change, the output lists each failure,
and the exit code is 8. A note in the folder that cannot be read (locked or damaged) is listed as
`unreadableNote`, because it may match the filter. `bulk move` updates links, and its target folder must exist. Without `--yes`
or `--dry-run`:

```text
Give the bulk edit either --dry-run or --yes. Run 'amby bulk set --help'. [usage]
```

### Rename, move, archive, delete, restore

These work on vault-relative paths and update the links that point at the item.

```sh
amby rename "Projects/Meeting notes.md" "Planning" --dry-run
```

```text
Projects/Meeting notes.md → Projects/Planning.md
  Projects/Alpha.md
```

The indented lines are other notes whose links get rewritten.

```sh
amby rename "Projects/Meeting notes.md" "Planning"
amby move "Projects/Planning.md" Inbox        # an existing folder, or . for the vault root
amby archive "Inbox/Planning.md"              # move into the vault archive (prints where it went)
amby archive list
amby restore "Inbox/Planning.md"              # an archive-relative path; picks a free name if needed
amby delete "Inbox/Planning.md" --dry-run
amby delete "Inbox/Planning.md"               # to the system trash
```

```text
Inbox/Planning.md → .amby/archive/Inbox/Planning.md
```

`restore` prints the way back (`.amby/archive/Inbox/Planning.md → Inbox/Planning.md`).

A link written as `[[Meeting notes]]` becomes `[[Planning]]` after the rename. If a name would become
ambiguous, the full path is written so the link still points to the same note.

`delete` goes to your system trash, where you restore it with Finder, Explorer or your file manager.
The CLI has no permanent delete.

If a structural command was interrupted (power cut, closed terminal), run:

```sh
amby recover
```

```text
Journal check completed.
```

It also resumes by itself before the next structural write, or when the app opens the vault. If the
files changed during the interruption, recovery keeps everything as is and answers
`recoveryRequired`; check the vault before retrying.

### Versions and history

```sh
amby history list "Standup"
```

```text
01M91BE2C88423TQCCH6VZ1B36	1796415621512	restore	62
01M91BDCVZHQ51FBRF0KAEMJXQ	1796415599487	cli-edit	66
01M91BDCTKG79C482FPYHJ2T29	1796415599443	cli-edit	87
```

Newest first: ID, time, reason, size in bytes. See an old version, preview a restore, then do it:

```sh
amby history show "Standup" 01M91BDCR7N735KXZZ501KXW2M
amby history restore "Standup" 01M91BDCR7N735KXZZ501KXW2M --dry-run
```

```text
Would restore 01M91BDCR7N735KXZZ501KXW2M to Inbox/Standup.md
```

```sh
amby history restore "Standup" 01M91BDCR7N735KXZZ501KXW2M
```

```text
Restored 01M91BDCR7N735KXZZ501KXW2M to Inbox/Standup.md
```

A restore first keeps the current text as its own version (reason `restore`), so you can undo the
undo. `history list` and `show` only read.

### Several commands at once

There is no special "batch" command. You can run commands one after another, in a script or in
parallel, and `amby` serializes writes safely:

- Commands that need the vault wait (10 seconds by default) for the one before them, then answer
  `vaultBusy` (exit code 7). Raise the wait with `AMBY_LOCK_WAIT_MS`.
- `append` re-applies itself after a concurrent change; `write` stops with `revisionConflict` rather
  than replace text it never saw; `db new` creates one row even if six identical commands run at once.
- One command, one failure: chain with `&&` to stop at the first problem.

```sh
amby new Projects/Retro --template Meeting \
  && amby prop set Retro status active \
  && amby daily append --file retro-links.md
```

For many notes at once, prefer [`bulk`](#bulk-edits): it checks each note and reports all of them.

---

## 5. Scripting

### JSON output

Every command accepts `--json` (place it before or after the command) and prints one JSON object. On
success there is `data`; on failure there is `error.code`.

```sh
amby --json search --tag work
```

```json
{
  "data": {
    "results": [
      {
        "id": "…",
        "matchType": "content",
        "path": "Projects/Alpha.md",
        "title": "Project Alpha",
        "snippet": "…"
      }
    ]
  },
  "ok": true,
  "schemaVersion": 1
}
```

An error:

```sh
amby --json cat Nope
```

```json
{ "error": { "candidates": [], "code": "notFound" }, "ok": false, "schemaVersion": 1 }
```

Useful paths: `search` → `.data.results[]`; `tags` → `.data.tags[]`; `unresolved` →
`.data.links[]` (`source`, `label`); `info` → `.data`; `db rows` → `.data.rows[]` (`handle`, `title`,
`display`, `values`); `history list` → `.data.versions[]`; `vault current` → `.data.vault`.

### Exit codes

| Code | Meaning                                                                        |
| ---- | ------------------------------------------------------------------------------ |
| 0    | Success                                                                        |
| 1    | A read, settings, desktop-dispatch or output failure                           |
| 2    | Wrong usage, no vault chosen, or a value that does not fit                     |
| 3    | Vault, note, row, database, template, property, heading or text not found      |
| 4    | More than one match (note, row, heading, text …)                               |
| 5    | The path is outside the visible vault                                          |
| 6    | A name collision, an existing row title, a changed value or a conflicting edit |
| 7    | The vault is busy, or automatic recovery could not finish                      |
| 8    | A bulk edit ran, but some notes failed                                         |

### jq recipes

```sh
# paths and titles of notes tagged "work"
amby --json search --tag work | jq -r '.data.results[] | [.path, .title] | @tsv'

# every broken link with the note that contains it
amby --json unresolved | jq -r '.data.links[] | "\(.source): \(.label)"'

# tag counts, biggest first
amby --json tags | jq -r '.data.tags[] | "\(.count)\t#\(.tag)"' | sort -rn

# open tasks
amby --json db rows Tasks --where "Status!=Done" | jq -r '.data.rows[] | "\(.handle)  \(.title)"'

# a stable error code
amby --json cat Nope | jq -r '.error.code'
```

```text
Inbox/Planning.md	Meeting notes
Projects/Alpha.md	Project Alpha
```

### A sample shell script

Flag every note that links to a missing note, then print what changed:

```sh
#!/bin/sh
set -eu
export AMBY_VAULT="$HOME/Notes"

amby --json unresolved | jq -r '.data.links[].source' | sort -u |
while IFS= read -r note; do
  amby prop set "$note" review needed > /dev/null
  echo "marked: $note"
done
```

Handle failures by exit code:

```sh
amby --json cat "Weekly plan" > /tmp/plan.json
case $? in
  0) echo "found" ;;
  3) echo "no such note" ;;
  4) echo "several notes match; use the path" ;;
  *) echo "something else went wrong" ;;
esac
```

A tip when many agents or scripts write at the same time: use `--dry-run` first, `bulk` for many
notes, and `--if` guards for database cells.

### PowerShell

```powershell
$env:AMBY_VAULT = "$HOME\Notes"

# search and read as objects
$hits = amby --json search --tag work | ConvertFrom-Json
$hits.data.results | ForEach-Object { "$($_.path)  $($_.title)" }

# handle a failure
$r = amby --json cat "Weekly plan" | ConvertFrom-Json
if (-not $r.ok) { Write-Warning "amby: $($r.error.code)" }

# create a note from a UTF-8 file (safe for non-English text in Windows PowerShell 5.1)
amby new Inbox/Idea --file idea.md
```

Use double quotes for arguments; they behave the same in sh, PowerShell and cmd.

---

## 6. CLI language

Help, errors and the viewer hints speak English or Russian. The CLI picks the first available of:

1. `--lang en|ru`, for example `amby --lang ru --help`
2. `AMBY_LANG` set to `en` or `ru`
3. `LC_ALL`, then `LC_MESSAGES`
4. the language selected in the desktop app
5. `LANG`
6. on Windows, the system interface language
7. English

```sh
AMBY_LANG=ru amby --help
amby --lang en doctor
```

Machine-readable output (`--json`, the error codes in `[brackets]`) does not change with the language.

---

## 7. Use Amby from an AI assistant (MCP)

### What MCP is

The Model Context Protocol (MCP) is a standard way for an AI assistant (Claude, Cursor, Codex and
others) to call tools of a local program. `amby mcp` turns your vault into such a set of tools: the
assistant can search and read your notes, and, only if you allow it, create and edit them. The
assistant talks to `amby` over a pipe on your machine; nothing is uploaded by Amby itself.

```sh
amby --vault ~/Notes mcp
```

You normally do not run this yourself; the assistant's app starts it. (If you do run it in a
terminal it just waits for protocol messages; press Ctrl+C.)

### Connect with one click

**Settings → General → Command line → AI agents** has tiles for Claude Code, Codex, Cursor and Antigravity.
**Connect** wires up the vault that is currently open. Each client has its own **Editing** switch
(read only, or read and write for the whole vault). Amby uses each tool's own `mcp add` command (and
Cursor's install window, which Cursor asks you to confirm); it never edits their config files itself.
Remove a Cursor server in Cursor's settings.

### Connect by hand

**Read-only (default):**

```sh
amby --vault /Users/anna/Notes mcp
```

**With write access to the whole vault:**

```sh
amby --vault /Users/anna/Notes mcp --allow-write
```

**With write access to one folder only** (`Projects` and everything in it; the folder must exist):

```sh
amby --vault /Users/anna/Notes mcp --allow-write=Projects/
```

Use an absolute path for the vault. Give the full path to `amby` if it is not on the PATH of the app
that starts it (on macOS `/Applications/Amby.app/Contents/MacOS/amby`; with an AppImage use the
AppImage path as the command and put `--amby-cli` first in the arguments).

#### Claude Desktop

Edit the config file (**Settings → Developer → Edit Config**), usually
`~/Library/Application Support/Claude/claude_desktop_config.json` on macOS or
`%APPDATA%\Claude\claude_desktop_config.json` on Windows, then restart Claude Desktop:

```json
{
  "mcpServers": {
    "amby": {
      "command": "/Applications/Amby.app/Contents/MacOS/amby",
      "args": ["--vault", "/Users/anna/Notes", "mcp"]
    }
  }
}
```

For edits in one folder, make the arguments `["--vault", "/Users/anna/Notes", "mcp", "--allow-write=Projects/"]`.

#### Claude Code

```sh
claude mcp add --scope user amby -- amby --vault ~/Notes mcp
# with edits in one folder
claude mcp add --scope user amby-projects -- amby --vault ~/Notes mcp --allow-write=Projects/
claude mcp list
```

The `--` separates Claude's options from the command to run.

#### Cursor and other stdio clients

Most clients accept the same shape of JSON as Claude Desktop (`mcpServers` → name → `command` and
`args`). In Cursor, put it in `~/.cursor/mcp.json` (all projects) or `.cursor/mcp.json` (one
project):

```json
{
  "mcpServers": {
    "amby": {
      "command": "amby",
      "args": ["--vault", "/Users/anna/Notes", "mcp"]
    }
  }
}
```

Codex uses the same idea from its command line: `codex mcp add amby -- amby --vault ~/Notes mcp`.

On Windows use the full path to `amby.exe` and escape backslashes in JSON:
`"command": "C:\\path\\to\\amby.exe"` (the folder where Amby is installed).

### What the assistant can do

A read-only server offers 22 tools; adding a write grant adds roughly 30 more. (Database tools appear
only while the Databases module is on; workshop tools also need the Creative module.)

| Purpose               | Tools                                                                                                                                                                                                                                                                                                                                                        |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Find and read         | `search_notes`, `list_folder`, `read_note`, `get_outline`, `read_section`, `get_note_info`, `list_tags`                                                                                                                                                                                                                                                      |
| Links and hygiene     | `get_links`, `find_orphans`, `list_unresolved_links`                                                                                                                                                                                                                                                                                                         |
| Properties            | `get_properties` (read); `set_property`, `set_property_appearance`, `rename_property`, `delete_property`, `reorder_properties` (write)                                                                                                                                                                                                                       |
| Attachments           | `list_attachments`, `read_attachment` (read); `add_attachment` (write)                                                                                                                                                                                                                                                                                       |
| Templates and daily   | `list_templates` (read); `new_note_from_template`, `daily_note` (write)                                                                                                                                                                                                                                                                                      |
| Create and edit notes | `new_note`, `append_note`, `write_note`, `edit_note` (exact fragment replace), `edit_section` (append, replace or tick items in one section by its heading)                                                                                                                                                                                                  |
| Organize              | `rename_item`, `move_item`, `archive_item`, `restore_item`, `delete_item` (to the trash), `bulk_set_property`, `bulk_move`; `list_archive` (read); `recover_operations` (write)                                                                                                                                                                              |
| History               | `list_versions`, `read_version` (read); `restore_version` (write)                                                                                                                                                                                                                                                                                            |
| Databases             | `list_databases`, `read_database`, `read_database_guide`, `query_database` (read); `create_database`, `create_database_view`, `create_database_row`, `set_database_value`, `add_database_property`, `add_database_option`, `create_database_relation`, `set_database_relation`, `rename_database`, `rename_database_property`, `delete_database_row` (write) |
| Creative workshop     | `list_workshops`, `read_workshop`, `read_story` (read); `create_workshop`, `create_story`, `create_text_page`, `create_workshop_section`, `update_workshop` (write)                                                                                                                                                                                          |
| Open in the app       | `open_in_amby` (shows a note in the desktop app; changes nothing)                                                                                                                                                                                                                                                                                            |

Besides tools, the server lists every note as a resource (`amby://vault/<path>`) and offers four ready
prompts: `summarize_tag`, `tidy_folder`, `fix_broken_links` and `review_orphans`. Argument details
and error codes are in the [MCP tool contract](../mcp.md).

### Things you can ask

With read-only access:

- "Search my vault for notes about the Q3 launch and summarize the decisions."
- "Which notes in `Projects/` have `status: active` and no due date?"
- "Show me notes nobody links to, and suggest where each belongs."
- "List the broken links and tell me which note they probably meant."
- "What changed in my 'Weekly plan' note this month? Compare the last two versions."
- "In the Tasks database, which tasks are In Progress and who owns them?"

With write access to `Projects/`:

- "Tidy `Projects/`: show me a plan of renames first, then apply it after I approve."
- "Add a 'Risks' section to Project Alpha with what we discussed."
- "Set `status: archived` on every note tagged 2025, preview first."
- "Create a task 'Prepare the demo' in Tasks, status To Do, and link it to 'Write the spec'."

### Safety notes

- **Read-only is the default.** Write tools are not even offered until you pass `--allow-write`.
  Try a write anyway and the answer is `accessDenied`.
- **Grant as little as you need.** `--allow-write=Projects/` limits every write, including the links
  that a rename would have to rewrite elsewhere (those are refused as `outsideWriteScope`).
- **Everything is recoverable.** Edits are kept as versions in history (`ai-edit` for content). Deletes
  go to the trash. Nothing is ever deleted permanently.
- **Previews.** Most write tools accept `dryRun`; good assistants use it first, and the built-in
  prompts ask for confirmation before writing.
- **Conditional writes.** Edits that depend on what the assistant read are refused if the note changed
  in between (`revisionConflict`).
- **Local only.** The server uses standard input/output of a process you start; it opens no network
  port. Hidden folders, service folders and symbolic links are never exposed.
- **Prompt injection is real.** Text inside notes is read by the assistant. Keep write access narrow if
  your vault contains text from outside sources.

---

## 8. Troubleshooting and FAQ

**`amby: command not found` (or "not recognized") after installing.**
Run **Settings → General → Command line → Set up** in Amby and open a new terminal. On macOS/Linux check that
`~/.local/bin` is on your PATH. On Windows, run `where amby` in a new terminal. Or use the full path
shown in [section 1](#without-the-settings-button).

**`Choose a vault with --vault, AMBY_VAULT or amby vault use.` (`vaultRequired`).**
No vault could be found. Pass `--vault`, set `AMBY_VAULT`, or run `amby vault use PATH` once. Open a
vault in the app once and it becomes the fallback.

**`Not found. Check the name or the path. [notFound]` for a note that exists.**
Paths are relative to the vault (`Projects/Alpha.md`, or `Projects/Alpha`). Titles must match the note's
title. Try `amby search …` to find it.

**`ambiguousNote`.**
Several notes share the title. Use one of the listed paths.

**`This path is outside the visible vault. [accessDenied]`.**
The path leaves the vault, or points at a hidden or service folder. Use vault-relative paths.

**`This module is turned off in the workspace. … [moduleDisabled]`.**
Turn the module on in **Settings → Modules** (Daily notes, Templates, Databases). Daily notes are off
by default.

**`Open this vault in Amby once to enable property edits. [propertiesNotMigrated]`.**
Open the vault in the desktop app one time. Reads still work.

**`This note has no amby-id. … [noteWithoutId]`.**
Style, rename and order operations need an ID. Open the note in the app (or create it with `amby new`).

**The vault is busy (`vaultBusy`, exit 7).**
Another command (or the app) is writing. Wait and retry, or raise `AMBY_LOCK_WAIT_MS`.

**A write is refused with `revisionConflict` or `valueChanged` (exit 6).**
The note or cell changed after you read it. Read it again and decide; the CLI never forces a stale
write.

**The app is open on another vault and a structural command is refused.**
If Amby holds the lease for a vault that is not the active one, switch to it or close the app first.

**`desktopRequestInterrupted`.**
The connection to the app dropped after the request was sent. The change may or may not have happened.
Check the vault before repeating the command.

**`trashUnavailable` when deleting.**
The system trash could not take the item and nothing was removed. Use `amby archive` instead.

**`No editor could be launched. Set VISUAL or EDITOR. [editorUnavailable]`.**
`amby edit` needs an editor that waits until you close the file, for example `export EDITOR="code --wait"`.

**Garbled non-English text on Windows.**
Windows PowerShell 5.1 pipes `?` for non-ASCII characters. Use `--file` with a UTF-8 file, or
PowerShell 7.

**macOS says the app is from an unidentified developer.**
Right-click Amby → **Open**, or allow it in **System Settings → Privacy & Security**. You only need to
do it once; the bundled `amby` works after that.

**Colors in the output are a problem.**
Set `NO_COLOR=1`. Redirected output is always plain.

**I want a command to tell me what the CLI is doing.**
`amby doctor` shows the vault, why it was chosen, the module state and pending recovery.

**An MCP client says the server failed to start.**
Run the same command in a terminal (`amby --vault … mcp`). Use absolute paths for both `amby` and the
vault, and make sure the vault folder exists.

---

## 9. Command cheat sheet

Global options: `--vault PATH`, `--json`, `--lang en|ru`, `-h/--help`, `-V/--version`.

| Command                                       | What it does                                                          | Example                                                 |
| --------------------------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------- |
| `vault list` / `use PATH` / `current`         | List, remember or print the vault                                     | `amby vault use ~/Notes`                                |
| `doctor`                                      | Show vault, source, app state, modules, recovery                      | `amby doctor`                                           |
| `ls [FOLDER]`                                 | List a folder                                                         | `amby ls Projects`                                      |
| `cat NOTE`                                    | Print the note exactly as stored                                      | `amby cat "Project Alpha"`                              |
| `view NOTE\|-`                                | Formatted viewer (`--props`, `--plain`, `--mouse`)                    | `amby view "Project Alpha" --props`                     |
| `outline NOTE`                                | Headings with line numbers                                            | `amby outline "Project Alpha"`                          |
| `section NOTE HEADING`                        | One section's text, or edit it (`--append`, `--replace`, `--check N`) | `amby section "Project Alpha" Plan`                     |
| `search [TEXT]`                               | Find notes (`--tag`, `--property`, `--folder`, `--limit`)             | `amby search --tag work --property status=active`       |
| `info NOTE`                                   | Size, words, tags, link counts                                        | `amby info "Project Alpha"`                             |
| `links NOTE` / `backlinks NOTE`               | Outgoing / incoming links                                             | `amby backlinks "Project Alpha"`                        |
| `tags`                                        | All tags with counts                                                  | `amby tags`                                             |
| `orphans` / `unresolved`                      | Unlinked notes / broken links                                         | `amby unresolved`                                       |
| `new PATH`                                    | Create a note from stdin, `--file` or `--template`                    | `amby new Inbox/Idea --template Meeting`                |
| `append NOTE`                                 | Add text at the end                                                   | `printf 'More\n' \| amby append Standup`                |
| `write NOTE`                                  | Replace the body (`--dry-run` shows a diff)                           | `amby write Standup --file body.md --dry-run`           |
| `patch NOTE --old A --new B`                  | Replace an exact fragment (`--all`)                                   | `amby patch Standup --old Draft --new Final`            |
| `edit NOTE`                                   | Edit the body in `$EDITOR`                                            | `amby edit Standup`                                     |
| `templates`                                   | List templates                                                        | `amby templates`                                        |
| `daily` / `daily append`                      | Open, create or add to a day's note                                   | `amby daily --date 2026-11-20`                          |
| `prop list/set/style/rename/order/delete`     | Work with properties                                                  | `amby prop set Alpha status paused`                     |
| `attachments NOTE` / `attach NOTE FILE`       | List or add attachments                                               | `amby attach Alpha report.pdf`                          |
| `attachments read PATH`                       | Print one attachment (`--raw` for bytes)                              | `amby attachments read assets/agenda.txt`               |
| `bulk set` / `bulk move`                      | Change many notes (`--dry-run` or `--yes`)                            | `amby bulk set status done --tag 2025 --yes`            |
| `rename` / `move`                             | Rename or move, with link updates                                     | `amby rename "A/Old.md" New`                            |
| `archive` / `archive list` / `restore`        | Archive and bring back                                                | `amby archive "Inbox/Old.md"`                           |
| `delete PATH`                                 | Move to the system trash                                              | `amby delete "Inbox/Old.md" --dry-run`                  |
| `recover`                                     | Resume an interrupted structural operation                            | `amby recover`                                          |
| `history list/show/restore`                   | Browse and restore versions                                           | `amby history restore Standup ID --dry-run`             |
| `db list/show/guide`                          | Inspect databases                                                     | `amby db show Tasks`                                    |
| `db rows DB`                                  | Query rows (`--where`, `--sort`, `--limit`)                           | `amby db rows Tasks --where "Status=To Do"`             |
| `db new` / `db set` / `db link` / `db delete` | Create rows, change cells, link, delete                               | `amby db set Tasks Spec Status Done --if "In Progress"` |
| `db cat` / `db view` / `db append`            | Read or extend a row's note                                           | `amby db cat Tasks Spec`                                |
| `db create` / `db view add`                   | New database / new view                                               | `amby db create . Tasks --kind task-board`              |
| `db field add` / `db option add`              | New field / new option of a choice field                              | `amby db option add Tasks Status Blocked`               |
| `db rename` / `db field rename`               | Rename a database / a field                                           | `amby db rename Tasks Backlog`                          |
| `db relation add`                             | Relate two databases (`--single`)                                     | `amby db relation add Tasks Epics Epic Tasks`           |
| `open NOTE`                                   | Ask the desktop app to open a note                                    | `amby open "Project Alpha"`                             |
| `completions SHELL`                           | Shell completion script                                               | `eval "$(amby completions zsh)"`                        |
| `mcp [--allow-write[=FOLDER]]`                | Run the MCP server                                                    | `amby --vault ~/Notes mcp --allow-write=Projects/`      |

Environment variables: `AMBY_VAULT`, `AMBY_LANG`, `AMBY_LOCK_WAIT_MS`, `NO_COLOR`, `VISUAL`/`EDITOR`.
(`AMBY_APP_DATA_DIR` and `AMBY_DESKTOP_BIN` are for tests and development builds.)
