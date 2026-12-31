# Sync server map

The whole workspace, its commands and rules: [sync map](../MAP.md).

Bearer authentication (П5) accepts any ASCII casing of the scheme and one or more spaces before the
token. The HTTP regression test lives in [conformance/tests/auth.rs](../conformance/tests/auth.rs).

Inside [server/src/](src/lib.rs):

- **[db.rs](src/db.rs)** — SQLite in WAL mode, schema version and migrations (checked before and after), `instance_id`, fake-salt secret
- **[store.rs](src/store.rs)** — `BlobStore` (files under `blobs/` (runtime server data), parts, atomic join) and `UserStore` (database) behind traits
- **[plans.rs](src/plans.rs)** — the plans file: strict parsing, effective limits under the server ceilings (appendix Е, П50–П54)
- **[quota.rs](src/quota.rs)** — live / pending / history bytes by queries over the indexes, the plan of a user (П55, П61)
- **[state.rs](src/state.rs)** — `AppState`: settings, clock, stores, the broadcast channel for event streams
- **[config.rs](src/config.rs)** — `AMBY_SYNC_*` variables, the HTTPS rule
- **[app.rs](src/app.rs)** — the router; unknown path and wrong method answer in JSON
- **[http/util.rs](src/http/util.rs)** — errors (П4), strict hex (П2), reading a body with a limit (П8), token check (П5), client address (П16)
- **[http/account.rs](src/http/account.rs)** — prelogin, enrol, login, recover, keys, device/account renames (П11–П19)
- **[http/throttle.rs](src/http/throttle.rs)** — the two failure counters (П16)
- **[http/spaces.rs](src/http/spaces.rs)** — spaces and the ownership lookup (П6, П20)
- **[http/blobs.rs](src/http/blobs.rs)** — bodies in parts, resume, ranges, quota (П21–П25, П42)
- **[http/commit.rs](src/http/commit.rs)** — the atomic commit (П26–П30)
- **[http/feed.rs](src/http/feed.rs)** — compressed change feed, history (П31–П33)
- **[http/events.rs](src/http/events.rs)** — server-sent events, closed for a revoked device (П34)
- **[maintenance.rs](src/maintenance.rs)** — cleanup by the `Clock` only (П35–П37)
- **[admin.rs](src/admin.rs)** — `user add | list | remove`, `backup` (П38, П39)
- **[main.rs](src/main.rs)** — the command line, `serve` with cleanup every ten minutes, `healthcheck`

Appendix Е (tariffs and limits; decisions П50–П62, Д73–Д78, У1–У5). Written **tests first**: the stubs below answer
`not_implemented` / `501`, the tests are red as intended, another session writes the code with the tests frozen. Report with the
table "requirement → test", the red run and the open points: `sync-plans-tests-report.md` (local archive).
`npm run sync:plans:red` groups the red tests of this workspace by reason (checks the list in
[plans-red-manifest.json](../plans-red-manifest.json) with [plans_red.py](../plans_red.py); after the implementation `--expect-green`),
`sync:plans:red:app` does the same for the application and vitest, `sync:plans:measure` is the measurement of the quota check (Е.10-7).

- **[server/src/plans.rs](src/plans.rs)** — the plans file (П50–П52), `EffectiveLimits` (П54): stubs
- **[server/tests/plans.rs](tests/plans.rs), [migration.rs](tests/migration.rs)** — parsing, resolution, ceilings; schema 1 → 2 (П58) with the hand-made fixture [common/legacy_v1.rs](tests/common/legacy_v1.rs)
- **[conformance/tests/plans.rs](../conformance/tests/plans.rs), `quota.rs`, `blobs.rs`, `limits.rs`, `spaces.rs`, `commits.rs`, `retention.rs`, `admin.rs`, `durability.rs`, `info.rs`** — the rows of Е.9 on a running server; [measure.rs](../conformance/tests/measure.rs) is the ignored measurement
- **`admin::run_cli` in [server/src/admin.rs](src/admin.rs)** — the commands `user plan …`, `plans …`, `space …` (П53): stub, `main.rs` forwards to it
- **[sim/tests/limits_e.rs](../sim/tests/limits_e.rs), [sim/src/limits.rs](../sim/src/limits.rs)** — engine scenarios Д73–Д78 against the real server with plans; random scenarios with the six invariants of Е.9 and the history ceiling
- **[client/tests/account.rs](../client/tests/account.rs)** — `SyncClient::account`, `blob_start_replacing`, `blob_delete` (stubs in `sync/client/src/spaces.rs`)

Open signup (Рег1–Рег4): `sync/server/src/http/account.rs`, `throttle.rs` and `config.rs`; opt-in `AMBY_SYNC_OPEN_REGISTRATION`, advertised by `registration.open` in the `/v1/info` (runtime endpoint) response. Invitation names stay reserved; signup attempts share an IP budget. Tests: `sync/conformance/tests/auth.rs`, `info.rs`, `sync/server/tests/config.rs`. App raw-file policy: 30,000,000 bytes in `EngineConfig`.

Account login rename uses password proof and a base username at `/v1/account/username` (runtime endpoint); device PUT replaces only the fixed sealed name. Client flows preserve AK/tokens, while the app refreshes remote login names when listing devices.

ASCII username folding is shared by server and client through `proto::normalize_username`; storage, uniqueness, prelogin salts and login throttles use lowercase. Passwords and encrypted device/space names retain their case.

Server-space deletion (Э5, appendix Л, Л1–Л11): `DELETE /v1/spaces/{space_id}` in
`sync/server/src/http/spaces.rs` (rows first, bodies after, under the lock; the open event stream of the
space ends with `HubEvent::SpaceRemoved`), `client::SyncClient::delete_space`, and the application's
`SyncRuntime::delete_space` (stops the session, saves the switch off, then DELETE; a `404`/`405` counts
only when the space list proves the id absent). Contract: delete only the server copy; all local user
files remain. Test batch and coverage: [report](../../docs/road/target/sync-delete-space-tests.md).
