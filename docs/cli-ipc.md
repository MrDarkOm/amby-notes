# Local CLI protocol

When a structural write cannot acquire the vault's process lease, the CLI
connects to desktop Amby for the same app-data profile. The desktop may operate
only on its current canonical vault. It checks that root while holding the
mutation gate, which also orders vault switches and editor saves. The desktop
uses the same structural planner, no-replace writes and recovery journal as the
standalone CLI.

## Transport

On Unix the endpoint is a Unix-domain socket in a private directory under
`/tmp`. The directory is specific to the local user and to a digest of the
canonical app-data profile path. The client and server also verify the peer's
effective user ID. A listener lock prevents a second server from taking over a
live endpoint. The next server can remove a stale socket after acquiring the
listener lock.

On Windows the endpoint is a local named pipe specific to the current user SID
and the canonical app-data profile. The protected pipe ACL grants access to that
SID. Remote clients are rejected and the client checks the server's user SID
before sending a request.

Each connection carries one request and one response. A frame starts with a
four-byte unsigned big-endian length followed by a UTF-8 JSON document. The
maximum request size is 64 KiB. The maximum response size is 8 MiB. The server
allows five seconds to receive a request. The CLI waits for the result for up to
five minutes. A disconnect or timeout after connecting leaves the outcome
unconfirmed and returns `desktopRequestInterrupted`. The CLI never resends the
request or writes directly in that case.

## Version 1

```json
{
  "version": 1,
  "vault": "/canonical/path/to/vault",
  "action": { "kind": "rename", "path": "Projects/Old.md", "name": "New" }
}
```

The action is `rename` with `path` and `name`, `move` with `path` and `folder`,
`archive` or `restore` with `path`, or `recover`. The additive `tool` action carries the MCP mutation and its folder grant; `amby db new` sends the mutation `createDatabaseRowWith` (the database, title, plain values by property name, an optional template name, optional Markdown `description`, and `unique`), a new kind that the older `createDatabaseRow` does not share. `createDatabase` may also carry `databaseKind` (`taskBoard`) and `labels`, and `createDatabaseView` is a new mutation (database, name, layout, optional group and `expectedRevision`); both fields are sent only when used, so an older desktop is never sent a field it does not know. The desktop checks that grant before publication and never replays an unrelated journal for a tool request. Paths in the action are relative
to the vault or, for `restore`, to the archive. The server returns
`desktopProtocolVersion` for another version, `invalidArguments` for an invalid
action, and `vaultNotActive` for an inactive or different vault.

```json
{
  "version": 1,
  "result": {
    "Ok": {
      "kind": "mutation",
      "value": {
        "source": "Projects/Old.md",
        "destination": "Projects/New.md",
        "rewrittenPaths": ["Reference.md"],
        "dryRun": false
      }
    }
  }
}
```

Recovery returns `{"Ok":{"kind":"recovery","value":true}}` when a structural
journal was resumed and `false` when there was no structural journal. The MCP tool
`recover_operations` sends the same action, from the same function as `amby recover`. The MCP tools
`create_database_row` and `set_database_value` (with `also` or `onlyIf`) send the same mutations as
`amby db new` (`createDatabaseRowWith`) and `amby db set` (`setDatabaseCells`), so the repeat rules
below apply to them unchanged. An error
uses `{"Err":"code"}` in the result. The CLI converts these frames to its usual
[command output and exit codes](cli.md#json-and-exit-codes).

The additive read-only `status` action reports whether the desktop holds a
lease for the requested canonical vault. It returns
`{"Ok":{"kind":"status","value":{"holdsLease":true}}}` when the existing
desktop reservation is held, and false otherwise, including with no open
vault. The request creates no reservation and performs no recovery. Its
response timeout is five seconds. An older desktop can return
`invalidArguments`; `amby doctor` reports that endpoint as reachable with
unknown protocol status.

The additive `restoreVersion` action carries `path` (vault-relative) and `id`
(version ULID) for `amby history restore`. The desktop verifies that the
snapshot belongs to `path`, snapshots the current bytes first, writes the
restored bytes atomically, refreshes the index without assigning IDs and
returns `{"Ok":{"kind":"restoreVersion","value":{...}}}`. Because restoring a
version is not repeatable after an unread answer, an older desktop refusal
(`invalidArguments` or `desktopProtocolVersion`) stays final with a
compatibility hint (`olderDesktop: true` in `--json`).

`vaultNotActive` means nothing was executed, so the CLI may ask again, at most once a
second, while it [waits for the lease](cli.md#several-commands-at-once); when the wait
ends it reports `vaultBusy`. After any other answer, or none, it does not ask again.

## Older desktop

The desktop answers `invalidArguments` when it cannot read a request: an older Amby does not know a
newer mutation, and that answer is sent by `read_request` before anything is executed.
`desktopProtocolVersion` is returned only there too, before parsing. But `invalidArguments` is also
returned by tools for arguments they refuse, and some of those paths (`domain_error` of the database
mutations, `project_error` of the journaled workshop operations) classify a failure after work has
started, so the code alone does not prove that nothing was published. It stays final, like every
answer except `vaultBusy` and `vaultNotActive`, with one exception that does not depend on that proof.

A request whose own guard makes a second write impossible is asked again while the vault's lease is
taken, at most once a second, after either of the two answers
(`Mutation::repeatable_after_unread`, one exhaustive `match` next to the type; `busy::run` takes it
explicitly):

- a single value change with a guard (`expectedValue`, which `db set` always sends, or
  `expectedRevision`). The guard is fixed before the first request and never read again between
  tries. It is compared under the lease with the cell as it is then, and the change is one journaled
  batch of one file, so a second run after a publication ends in `valueChanged` or `revisionConflict`
  (or, when the new value equals the expected one, rewrites the same bytes) and never writes twice;
- one new row with `unique` (`db new` without `--duplicate`): the row is one file published without
  replacing anything, default template included, and the title check runs under the same lease, so a
  second run ends in `rowExists`.

Links, new databases and views, property changes, the workshop, structural operations, a change
without a guard and `--duplicate` keep the answer final. `setDatabaseCells` (`db set` with `--also` or `--only-if`) is repeatable like the plain guarded change,
because its primary cell is guarded by `expectedValue`: a repeat after a publication ends in `valueChanged`
and writes nothing. A repeat that would only repeat a no-op (the cell already holds the new value, which
the guard alone would let through, also by another case, alias or ID of the option) is refused with
`valueChanged` under the lease (`execute_offline_as`, `retried`), so it can never overwrite what another
writer put in the other cells. A third writer who puts the expected value back between two tries makes the
repeat a fresh take, as for the plain change. It is a new kind, so a desktop that does not know it answers
`invalidArguments` unread and nothing is written; it can never be read as `setDatabaseValue` (the kinds
have different fields and none accepts the other's), so a guard is never dropped. A lost answer (`desktopRequestInterrupted`)
is final for every request. If the lease is still taken at the deadline, the desktop's own code is
returned, `--json` has `olderDesktop: true` and the text adds a line that the open Amby may be older
than the command (English or Russian). No wire format or version changes. One caveat: if someone
deletes a row that the first try published, between the tries, the repeat makes it again.

## Workspace module changes

`setModules` carries a `change` object with the canonical ID arrays `enable`
and `disable`, the booleans `withDependents` and `dryRun`, and an optional
`expectedRevision`. The interactive switcher sends the revision it displayed
for confirmation. The desktop validates the active canonical vault and applies
the shared module plan under its mutation gate. The `modules` reply contains
`enabled`, `disabled`, `dependents` and `dryRun`. The CLI reports a nonempty
`dependents` array as `moduleRequired`.

If the workspace needs its preset migrated, the desktop requests its ordinary
renderer migration and waits for the migration journal to finalize before
applying the change. `workspace:config-changed` carries the vault generation
to the renderer after a successful change. The filesystem watcher also emits
the event for external changes to `.amby/workspace.json`.
