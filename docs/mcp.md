# Amby MCP tools

> For setup instructions and example prompts, see the [CLI and MCP user guide](guide/cli.md#7-use-amby-from-an-ai-assistant-mcp). This file is the technical contract.

Run `amby --vault /path/to/vault mcp` as a local stdio MCP server. The process
selects one vault at startup. The default grant is read-only. Use
`--allow-write` for the visible vault or `--allow-write=Projects/` to grant
writes under an existing folder. Reads cover the visible vault in both modes. A
read-only server does not offer the write tools at all: they are missing from
`tools/list`, and a call to one is refused, so an assistant connected without
`--allow-write` cannot see or use them.
Standard output is reserved for JSON-RPC. Tool calls return text containing JSON
for compatibility and provide `structuredContent` for newer negotiated MCP
versions.

## Tools

| Tool                                    | Arguments                                                                                                                                         |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `search_notes`                          | Optional `query`, `tags`, `properties` (`[{name, value?}]`), `folder`, `limit`; at least a query or a filter                                      |
| `list_folder`                           | `path`                                                                                                                                            |
| `list_tags`                             | None                                                                                                                                              |
| `read_note`                             | `id` (a note ID or a vault-relative path) and optional `offset`, `maxChars`                                                                       |
| `get_links`                             | `id` (a note ID or a vault-relative path)                                                                                                         |
| `get_properties`                        | `path`                                                                                                                                            |
| `find_orphans`, `list_unresolved_links` | Optional `folder`, `limit`                                                                                                                        |
| `get_note_info`, `list_attachments`     | `id` (a note ID or a vault-relative path)                                                                                                         |
| `list_versions`                         | `path` and optional `limit` (1–1000, 50 when omitted)                                                                                             |
| `read_attachment`                       | `path`                                                                                                                                            |
| `list_templates`                        | None                                                                                                                                              |
| `list_archive`                          | None                                                                                                                                              |
| `list_modules`                          | None                                                                                                                                              |
| `list_databases`                        | None                                                                                                                                              |
| `read_database`                         | `databaseId`                                                                                                                                      |
| `read_database_guide`                   | `databaseId`                                                                                                                                      |
| `query_database`                        | `databaseId` and optional `search`, `where`, `sort`, `limit`, `cursor`                                                                            |
| `list_workshops`                        | None                                                                                                                                              |
| `read_workshop`                         | `workshopId`                                                                                                                                      |
| `read_story`                            | `storyId`                                                                                                                                         |
| `new_note`, `append_note`, `write_note` | `path`, `content` and optional `dryRun`; `append_note` also takes `database` with `onlyIf` (cells of the row that must hold)                      |
| `new_note_from_template`                | `path`, `template` and optional `dryRun`                                                                                                          |
| `daily_note`                            | Optional `date` (`YYYY-MM-DD`), `folder`, `template`, `append`, `dryRun`                                                                          |
| `edit_section`                          | `path`, `heading` and optional `occurrence`, one of `append`, `replace`, `check`/`uncheck` (lists of positions), and optional `dryRun`            |
| `rename_item`                           | `path`, `name` (a new stem for a file) and optional `dryRun`                                                                                      |
| `move_item`                             | `path`, `folder` (an existing directory or `.`) and optional `dryRun`                                                                             |
| `archive_item`, `restore_item`          | `path` and optional `dryRun`                                                                                                                      |
| `delete_item`                           | `path` and optional `dryRun`                                                                                                                      |
| `set_property`                          | `path`, `name`, `value` (string, number, flag, list of scalars or `null`) and optional `type`                                                     |
| `set_property_appearance`               | `path`, `name` and at least one of `type`, `icon`, `settings` (`{options, default, colors}`)                                                      |
| `rename_property`                       | `path`, `name`, `newName`                                                                                                                         |
| `delete_property`                       | `path`, `name`                                                                                                                                    |
| `reorder_properties`                    | `path`, `names`                                                                                                                                   |
| `recover_operations`                    | None                                                                                                                                              |
| `add_attachment`                        | `path` (the note), `name`, `data` (base64) and optional `link`                                                                                    |
| `bulk_set_property`                     | `filter`, `name`, `value` and optional `type`, `dryRun`                                                                                           |
| `bulk_move`                             | `filter`, `folder` and optional `dryRun`                                                                                                          |
| `create_database`                       | `parent`, `name` and optional `kind`, `labels`, `dryRun`                                                                                          |
| `create_database_view`                  | `databaseId`, `name`, `layout`, `expectedRevision` and optional `group`, `dryRun`                                                                 |
| `create_database_row`                   | `databaseId`, `title` and optional `values`, `template`, `description`, `duplicate`, `dryRun`                                                     |
| `rename_database`                       | `databaseId`, `name`, `expectedRevision`                                                                                                          |
| `rename_database_property`              | `databaseId`, `propertyId`, `name`, `expectedRevision`                                                                                            |
| `add_database_property`                 | `databaseId`, `name`, `propertyType`, `expectedRevision` and optional `options`, `dryRun`                                                         |
| `add_database_option`                   | `databaseId`, `propertyId`, `name`, `expectedRevision` and optional `color` (`#rrggbb`), `group` (Status only), `dryRun`                          |
| `set_database_value`                    | `databaseId`, `noteId`, `propertyId`, `value`, one of `expectedValue`, `expectedRevision`, and optional `operationId`, `also`, `onlyIf`, `dryRun` |
| `create_database_relation`              | `databaseId`, `targetDatabaseId`, `name`, `inverseName`, `expectedRevision`, `expectedTargetRevision`, `operationId` and optional `maxItems`      |
| `set_database_relation`                 | `databaseId`, `noteId`, `propertyId`, `targetNoteIds`, `expectedRevision`, `operationId` and optional `dryRun`                                    |
| `create_workshop`                       | `parent`, `name`, `operationId`                                                                                                                   |
| `create_story`                          | `workshopId`, `title`, `operationId`                                                                                                              |
| `update_workshop`                       | `workshopId`, `expectedRevision`, `operationId` and at least one of `name`, `tags`                                                                |
| `create_text_page`                      | `storyId`, `title`, `levelId`, `orderKey` and optional `parentNoteId`, `formatId`                                                                 |
| `create_workshop_section`               | `workshopId`, `name`, `expectedRevision`, `operationId`                                                                                           |

`read_note` and `get_links` take a note ID from `search_notes` or `list_folder`, or
a vault-relative path. Note results carry `id`, `title` and `path`; search results
also carry a `snippet` and a `matchType`. Search filters work as in the CLI: every
tag must be present (nested tags match), each property condition needs the header
key and, with `value`, an equal value or list item, ignoring case.
Paths are vault-relative. `restore_item` takes an archive-relative path from
`list_archive`. For a root-level creation pass `parent: "."`. The database and
workshop tool results include stable IDs. `read_database` returns the manifest
revision, and `query_database` returns a raw revision for each row. Use the
revisions returned by the read tools when making conditional writes.

Database renames update the display name in the manifest (`amby db rename`). Property renames
(`amby db field rename`) keep the key used by stored values; `databaseId` may be a name here and
`propertyId` a name or ID. `create_database_relation` is `amby db relation add` (`maxItems: 1` is
`--single`). Workshop updates change the name and tags
in the workshop marker. To create a manuscript page, use the level and format
IDs from `read_story`. An `orderKey` contains 1–64 ASCII letters or digits and
controls the page order within its parent.

## Note properties

`get_properties` reads a note's header keys with their value, list items, type, icon,
settings, `fromTemplate`, `customized` and `readOnly`, plus the note ID and whether
the vault accepts property writes. The write tools follow the [CLI rules](cli.md#properties):
a missing property is created, an array value makes a list, `null` clears the value,
and `set_property_appearance` changes the presentation without touching the header.
Each write returns the note's properties after the change. A note must lie inside
the grant. Codes include `propertyNotFound`, `alreadyExists`, `ambiguousProperty`,
`propertiesNotMigrated`, `propertiesFormatNewer`, `propertiesReadOnly`,
`noteWithoutId` and `invalidFrontmatter`.

## Attachments

`list_attachments` follows the [CLI rules](cli.md#attachments). `read_attachment` reads
a file under a visible folder, `assets/` included: an image up to 10 MiB comes back as
MCP `image` content after the JSON text block, and another file up to 128 KiB as
base64 `data`. Larger files return `resultTooLarge`; Markdown notes return
`notAnAttachment` (use `read_note`). `add_attachment` decodes up to 25 MiB, writes a new
file under a random name in the note's assets folder and appends a link unless `link`
is false. The note must lie inside the grant; the new file goes where the editor puts
attachments, which may be the vault's `assets/`, and never replaces a file.

## Bulk edits

`bulk_set_property` and `bulk_move` take a `filter` with the arguments of
`search_notes` (without `limit`) and touch at most 200 notes. Each note is checked
against the grant and changed on its own. The result lists every note with `ok` or an
`error`, plus `total` and `failed`; a note in the folder that cannot be read is listed with
`unreadableNote`; `dryRun` lists the notes and those the grant
excludes without changing anything.

## Templates and daily notes

`list_templates` lists the notes in the templates folder by name and path.
`new_note_from_template` and `daily_note` follow the [CLI rules](cli.md#templates-and-daily-notes)
and the module settings: the new note gets its own ID, `{{title}}`, `{{date}}` and
`{{time}}` are filled in, and the template is not changed. `daily_note` returns the
note's `path` and `created`; with `append` it adds Markdown at the end, creating the
note first if needed. Both need a grant that contains the note, and `daily_note`
creates a missing daily folder only inside the grant. A switched-off module hides its
tools and refuses them with `moduleDisabled`.

## Working inside a note

`edit_note` replaces an exact fragment of a note's body (`oldText` → `newText`)
without rewriting the rest. The fragment must occur once (`textNotUnique`
otherwise) unless `replaceAll` is true; a missing fragment is `textNotFound`. The
YAML header is never edited here: use the property tools. Line breaks in both
texts follow the note's own, so a fragment copied from `read_note` matches a CRLF
note. `dryRun` returns a unified diff; the result has `replacements`. Like
`write_note`, it needs a grant that contains the note, keeps the previous text as
an `ai-edit` version, and refuses with `revisionConflict` if the note changed
between reading and publishing.

`edit_section` edits one section by its heading instead of by copied text; prefer
it for task and checklist sections. It takes `path`, `heading` and optional
`occurrence`, plus exactly one of `append` (lines added after the section's last
line) or `replace` (the new body under the heading), or `check` and/or `uncheck`
(lists of 1-based checklist positions in the section; nested items count, code
blocks do not; an item that is already ticked, even as `[X]`, stays as it is).
Anything else is `invalidArguments`. A section runs to the next heading of the same
or a higher level, subsections included. Errors are `headingNotFound`,
`headingNotUnique` (use `occurrence`) and `itemNotFound`. Only the changed bytes
are written, so the header, BOM and line endings stay. It is gated, previewed
(`dryRun`, a unified diff), versioned (`ai-edit`) and conflict-checked like
`edit_note`, and is a write tool: a read-only server does not offer it, and a
folder grant limits it to notes in that folder.

`get_outline` lists a note's ATX headings with `level`, `text` and 1-based `line`
(headings in fenced code and in the header are skipped). `read_section` returns
one heading line and everything under it up to the next heading of the same or a
higher level, as `content` with `startLine` and `endLine`. Headings are compared
without case; equal headings need `occurrence` (`headingNotUnique` otherwise).

## Versions

`list_versions` lists up to 50 versions history keeps of a note (`limit`, 1–1000, asks for fewer, as `amby history list --limit`), newest first,
with `id`, `createdAtMs`, `reason` (`ai-edit`, `cli-edit`, `restore`, …) and
`sizeBytes`; `total` counts all. `read_version` returns a version's text, up to
256 KiB. `restore_version` puts a version back as the note's text after keeping
the current text as a `restore` version, so a restore can itself be undone, and
refuses with `revisionConflict` if the note is saved while it runs. On macOS exFAT and
FAT disks it writes a separate copy beside the note instead (`asCopy: true`, `path` of the copy). It
needs a grant that contains the note; `dryRun` reports `changed` without writing.

## Recovery

`recover_operations` is `amby recover`: it finishes an interrupted rename, move, archive or restore from the
journal and returns `recovered` (`false` when there was none). Like every structural write it needs a
write grant, and because a journal may name items anywhere in the vault it needs the whole vault
(`--allow-write` without a folder; a folder grant is `outsideWriteScope`). It waits for the vault's lease
and, when desktop Amby holds it, asks the app over the [local IPC endpoint](cli-ipc.md) (`vaultBusy` when
none serves the vault).

## Opening in Amby

`open_in_amby` shows a visible note in desktop Amby, starting it if needed, and
returns `requested`. Nothing in the vault changes, so it is available without a
write grant; `desktopUnavailable` means no desktop app was found.

## Prompts

The server advertises `prompts`: `summarize_tag` (`tag`), `tidy_folder` (`folder`),
`fix_broken_links` and `review_orphans` (optional `folder`). Each returns one user
message that guides the agent through the tools and asks it to confirm before writing.

## Deletion

`delete_item` moves a note, bundle or folder to the operating system's trash. The
grant must contain the whole item, and the granted folder itself cannot be deleted.
A preview returns `affectedPaths`. If the trash refuses the item, nothing is removed
and the tool returns `trashUnavailable`. There is no permanent deletion.

`delete_database_row` (`databaseId`, `noteId`, optional `dryRun`) moves a row's note
of a writable database to the trash in the same way. The row must be inside the
grant (`outsideWriteScope` otherwise); relation values in other rows that point to
it are not changed.

## Resources

The server advertises the `resources` capability. `resources/list` pages through the
visible notes, 100 at a time, as `amby://vault/<percent-encoded path>` with the
`text/markdown` type; pass `nextCursor` back as `cursor`. `resources/read` returns the
note text, up to 4 MiB. Service folders, hidden paths and symbolic links are never
listed or read.

Clients may `resources/subscribe` to up to 100 notes (`resources/unsubscribe` ends
one). The server checks them about once a second and sends
`notifications/resources/updated` with the `uri` when a note is written, deleted or
created again, whoever changed it.

## Workspace modules

`list_modules` returns the same read-only catalogue as `amby modules --json`,
including each module's canonical ID, enabled state, prerequisites and
dependents. It is also available in the desktop AI panel. Ask the person
before changing their workspace setup. They can do so in Settings → Modules
or with `amby modules enable/disable`.

Database and workshop tools are listed only while their workspace modules are
enabled. Workshop tools require both Creative and Databases. A Standard
workspace with no saved module settings starts with Databases enabled and
Creative off. If a client still has a tool cached after deactivation, its next
call returns `moduleDisabled`. Re-list the tools after changing modules.
A delegated mutation also checks the desktop database runtime.

## Reading rows

```json
{
  "databaseId": "Tasks",
  "where": [
    { "property": "Assignee", "value": "agent" },
    { "property": "Status", "operator": "notEquals", "value": "Done" }
  ],
  "sort": [{ "property": "Status" }, { "property": "title", "direction": "desc" }]
}
```

Every condition in `where` (at most 20) must hold. `operator` is `equals` or `notEquals`;
`notEquals` includes empty cells. `value` is a plain value and `null` is an empty cell. A
Multi-select must contain the value, or every value of a list, and a relation is named by
its related row; neither takes `notEquals` with a value (`unsupportedFilter`), nor do files, formulas
and rollups take a filter. Text compares exactly. An option the property does not have is
`unknownOption` with the options, not an empty list.

A Status that has options is never empty: `set_database_value` with `null`, `set_property` / `delete_property` on a row's Status and the bulk edits answer `statusRequired` (with `property` and the `default` option) and write nothing. A row without a stored Status reads as that default in every read and every guard (`expectedValue`, `if`); its file is not rewritten.

`sort` takes at most 8 properties or `title`; empty cells come last. Options sort in the
order the property has them.

A row has `noteId`, its short `handle`, `title`, `path`, `revision`, `display` (values by
property name, with option names and the titles of related rows; empty cells are left
out) and the typed `values`. In the AI panel without vault search, a related row of another
database is shown by its ID.

`nextCursor` continues after the last row given. It belongs to its filter, order and
properties: when one changes, the answer is `staleCursor`. Rows changed between two calls
can be missed or repeated.

## Database values

`set_database_value` takes the same guards as `amby db set`. `also` (a list of `{property, value}`)
writes further cells of the row in the same single write, all or nothing, and `onlyIf` (a list of
`{property, value}`; `null` is an empty cell) refuses the whole change with `valueChanged`
(`property`, `current`) unless every one of those cells holds its value now. Both need
`expectedValue` (the value of the main cell now): `expectedRevision` and `operationId` cannot be
combined with them (`invalidArguments`), so that a guard is never dropped. `dryRun` checks the change
with the same refusals and writes nothing. `append_note` takes the same `onlyIf` together with
`database` (the database the note is a row of, by ID or name): the cells are compared with the exact
text the append is committed against (`amby db append --only-if`). Both are one function with the CLI.

`create_database_row` is `amby db new`: `values` (a list of `{property, value}`, as `--set`; a bad option
is `unknownOption`, a relation `relationValue`), `template` (a name; the database's default one when
omitted), `description` (Markdown) and `dryRun`. The description fills the template's localized
Description section or becomes the note body when there is no Description heading. A dry run
returns the supplied description and creates no row. **A title the database already has (trimmed, any case) is refused with `rowExists`
unless `duplicate` is true.** Before this change `create_database_row` made an empty row with the
database's default options and no title check, so a retry could make a second row; now it makes the row
of `amby db new`, with the default template applied. `read_database_guide` returns the text of
`amby db guide` (`databaseId`, `name`, `path`, `text`). `create_database` and `create_database_view`
take `dryRun` like `db create` and `db view add`.

`set_database_value` takes names as well as IDs. `databaseId` is an ID, a title in any
case or a folder (`./Tasks` starts at the vault root). `noteId` is an ID, a path, a
title in any case, the last six characters of the ID or, when the database has a text property named `Key` (or `Ключ`), the value of that property ([short keys](cli.md#databases)). `propertyId` is an ID or a name
in any case. Several matches return `ambiguousDatabase`, `ambiguousNote` (both with
`candidates`) or `ambiguousProperty`; an unknown property returns `propertyNotFound`
with `properties`. `read_database` and `query_database` name a database in the same way;
the other database tools take IDs.

`value` is a plain value (an option name, a list of option names, text, a number, a
flag, a date), the typed [property value format](database-format.md#7-property-values)
or `null`. An option is found by ID, name or former name, in any case of every script,
and is stored by its current name. An option the property does not have is refused:

```json
{ "error": "unknownOption", "property": "Status", "options": ["To Do", "Done"] }
```

Nothing is written then, and no option is created. `add_database_option` is the explicit way to
add one (the same code as `amby db option add`); add an option only when the person asked for it,
never to get past this error. A value of another type returns
`invalidValue`. Values already stored that match no option stay as they are.
`set_property`, `bulk_set_property` and `amby prop set` check the choice, number,
checkbox, date, text and URL properties of a row's database in the same way.

A call needs `expectedValue` or `expectedRevision`. `expectedValue` is the plain value
the cell must hold now, `null` for an empty cell. Otherwise the call returns
`valueChanged` with `current`, so two agents cannot take one task. It compares the files
of this device only; two synced devices follow the sync conflict rules. A repeated call
with the same `operationId` and arguments returns the first result.

An unreadable stored value (one the property cannot read completely: a list in a Status, a Multi-select item that is not text or is empty or repeated, `three` in a Number) is not an empty cell:
`expectedValue: null` gives `valueChanged` with the raw value as `current`, and only a plain unreadable
value can be named as the expected one. `set_property` on a database row refuses an unreadable list
or mapping with `unreadableValue`. `query_database` shows such a cell in `display` as it is written.

## Ready databases and views

`create_database` makes an empty database unless `kind` is `taskBoard` (`empty` is the default; an
unknown kind is `invalidArguments`). A task board is one write of one file: Status (To Do is the
default; To Do is not started, In Progress and Review are started, Done is done), Assignee
(Agent, Owner), Labels (a multi-select with no options), Depends on / Blocks (one relation of the
database to itself, with its reverse side), Session (text), the views Board (first and default,
grouped by Status) and Table, and a default row template with the headings Description, Acceptance
criteria (with one unchecked item, `- [ ] What must be true when this is done`) and Notes. Every new row starts at To Do (the default option). The template is applied by the toolbar "New" and the "+" buttons of the views in the app and by `amby db new` and `create_database_row` (the column's own Status wins over the template's). The reply carries `kind`.

`labels` names the parts in the language of the person; a missing key is the English name. Keys:
`property:status`, `status:todo`, `status:inProgress`, `status:review`, `status:done`,
`property:assignee`, `assignee:agent`, `assignee:owner`, `property:labels`, `property:dependsOn`,
`property:blocks`, `property:session`, `view:board`, `view:table`, `template:task`,
`heading:description`, `heading:criteria`, `heading:notes`, `item:criterion` (the text of the
first acceptance criterion, so that the editor reads it as a task). A name is one line of 1-100
characters, must differ from its neighbours in any case and script (properties, the options of one
property, views) and must not start with `amby-`; otherwise `invalidArguments` and nothing is created.
Option colors are distinct, chosen like the app's option editor does, also for `add_database_property`.

`create_database_view` adds a view to a database given by ID, name or folder. `layout` is `table`,
`board`, `list`, `gallery` or `chart`; `group` is a Select or Status property by name or ID and
is written as the app writes it after a column property is picked (a text property is `invalidGroup`
and lists the properties that can group; an unknown one is `propertyNotFound`). It needs the
Databases module, a write grant that covers the database, an unlocked database and its current
`expectedRevision`; the reply has `viewId`, `groupPropertyId` and the new `revision`.

## Database relations

`create_database_relation` creates a reciprocal pair of properties. Pass the
latest manifest revisions from `read_database` for both databases. For a
self-relation, pass the same revision twice. `maxItems: 1` limits the forward
property to one target. When omitted, the property can hold multiple targets.

`set_database_relation` replaces the targets of an existing Relation. The database,
the row and the property may be named as for a [value](#database-values), and each target
is a row of the database the relation points at, by ID, title, path or short handle (an
ambiguous or unknown one is an error, as for a value). The reply also has `property`,
the `row` and the `targets` with their `noteId`, `handle`, `title` and `path`.
Pass an empty list to unlink all targets from the source row. The preview
returns the exact record paths that will be written, including inverse values
that will be removed. Source and inverse writes require membership in the
grant. A one-way relation writes the source value and still validates the
requested targets. When any record would be written outside the grant,
preview and publication return `outsideWriteScope`.

Both operations use the existing Relation journals. Repeating a completed
request with the same `operationId` and arguments returns its previous result.
Use the revisions returned by the mutation for the next change.

## Write grants and previews

A preview returns `affectedPaths`, including the moved folder or file and any
files that would be rewritten. A folder entry represents the whole subtree.
Preview and publication both check the full plan against the grant. A rename
that requires an inbound link rewrite outside the folder returns
`outsideWriteScope`. The operation is prepared again under the writer lock at
publication, so intervening edits cannot make a preview grant wider access.

A folder grant also covers database and workshop writes in that folder.
[Database values](#database-values) are plain, typed or `null` to clear a value. Supported property additions and edits cover text,
numbers, checkboxes, dates, URLs, Select, Multi-select and Status.
`create_workshop` creates the starter sections, and `create_workshop_section`
creates a custom section. Journaled writes use a client-supplied
`operationId`. Retry the same request with the same ID, and use a fresh ID after
changing its arguments.

Read tools use a read-only catalog or an ephemeral in-memory projection. Row
queries use 25 rows by default and at most 100 per page. Pass `nextCursor` back
as `cursor` to continue. Catalogs return up to 100 entries and mark truncation.
Complex writes use a bounded request and a bounded affected-path preview.
Clients should inspect the tool error field. Common codes include
`accessDenied`, `outsideWriteScope`, `revisionConflict`, `operationIdReused`,
`vaultNotActive`, `recoveryRequired` and `desktopRequestInterrupted`. A schema change adds `propertyExists` (a property with that name, in any case) and `optionExists`; `optionNameInUse` means that rows still use this name for another, renamed option.

Operations that take the vault's lease wait up to 10 seconds for another command
and then return `vaultBusy` ([waiting](cli.md#several-commands-at-once)).
When desktop Amby owns the lease, complex operations use the
[local IPC endpoint](cli-ipc.md). The app validates the active vault and the
tool's grant again before publishing. Simple note edits retain the existing
external-edit workflow. An interrupted request with an unconfirmed result is
never automatically executed twice.

## Parity

Every MCP tool has a CLI counterpart, or an entry with its reason in the
[CLI/MCP parity table](../crates/amby-cli/src/parity.rs). A test fails when a tool is
added to `tools/list` without a row, or a row names a tool that no longer exists. See
[Parity in the CLI contract](cli.md#parity) for the rule.

The desktop AI panel is the third surface: it calls the same shared tool code in process
(no separate server) and offers every tool here as a read or as a proposal the user applies,
except the tools listed in `ai_tools::PANEL_EXCEPTIONS` (`open_in_amby`). A test of the
parity table fails on a tool the panel lacks. See the
[panel tool plan](road/ai-panel-tools.md#5-every-mcp-tool-in-the-panel-owner-decision-2026-12-05).
