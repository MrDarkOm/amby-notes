# Sync client map

The whole workspace, its commands and rules: [sync map](../MAP.md).

The sign-in client (stage Э4, the connect screen; report with the decisions for review:
`sync-e4-connect-report.md` (local archive)). Tests run against the server of
`conformance` in the process (`Target::from_env`, so also against a container):

- **[client/src/url.rs](src/url.rs)** — the address of a server and the HTTPS rule (П41)
- **[client/src/error.rs](src/error.rs)** — `ClientError`: machine codes of table Б.0.1, plain sentences (`describe`), `Retry-After`
- **[client/src/api.rs](src/api.rs)** — one method per request: info, prelogin, enroll, login, recover, keys, devices; no redirects, answer size limit, timeouts
- **[client/src/spaces.rs](src/spaces.rs)** — spaces, bodies in parts, commits (a version conflict is an answer), the change feed, notifications (SSE), limits (Б.3–Б.6)
- **[client/src/flows.rs](src/flows.rs)** — prepare an account (nothing sent), enrol, sign in, recover, devices; a new device signs in under a placeholder name first
- **[client/examples/second_device.rs](examples/second_device.rs)** — a second device for the manual check ([native-ui-smoke.md](../../docs/native-ui-smoke.md))
