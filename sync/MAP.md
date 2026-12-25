# Sync workspace map

Encrypted sync through a self-hosted server. The plan and every decision (Р1–Р14, promises О1–О8,
failures С1–С14) are in [sync-plan.md](../docs/sync-plan.md); read it before changing anything here.
**Tests come before code** (plan, section 6): do not edit a test to make it pass. A test that looks
wrong stops the work and is fixed in its own commit after review.

A separate Cargo workspace (decision Р12): it does not touch the desktop workspace’s `target/` or the app gates.
License AGPL-3.0-only. The application uses `client`, `core` and `proto` by path from
[src-tauri/src/sync/](../src-tauri/src/sync/mod.rs) (stage Э4: the connect screen, and the real ports, the
session and the screen of the sync of a vault around the engine of Э3).

- **[proto/](proto/src/lib.rs)** — wire constants of the protocol: part size, machine error codes (appendix Б)
- **[core/](core/src/lib.rs)** — cryptography (Э1) and the sync engine (Э3), no Tauri; I/O only through interfaces
- **[core/src/engine/](core/src/engine/mod.rs)** — the sync engine (Э3): ports and types, the pass, decisions of table Р7, appendix В
- **[server/](server/src/lib.rs)** — blind storage server (Э2): all of appendix Б; Dockerfile, compose with Caddy, README
- **[conformance/](conformance/src/lib.rs)** — server conformance suite: HTTP tests against any address, real client crypto (Э2)
- **[sim/](sim/src/lib.rs)** — deterministic simulation of the engine (Э3): virtual devices, the real server, faults, invariants, mini-engines
- **[simrun/](simrun/src/main.rs)** — runs the random scenarios of `sim` against the real engine for hours, in a few processes (Э3)
- **[client/](client/src/lib.rs)** — async client of the sign-in protocol (reqwest + rustls, no Tauri), shared by the app (Э4)
- **[reference/](reference/)** — independent Python reference of the byte format; generates `vectors/format-v1.json`
- **[vectors/](vectors/)** — test vectors: `standards.json` (from RFCs, by hand) and `format-v1.json` (generated)
- **[deny.toml](deny.toml)** — cargo-deny: licenses and advisories
- **[core/fuzz/](core/fuzz/Cargo.toml)** — cargo-fuzz targets (nightly only)

Commands (see [package.json](../package.json)): `npm run sync:test`, `sync:lint` (fmt, clippy,
cargo-deny), `sync:conformance:red` (sorts the failures of the stub server by reason),
`sync:sim:red` (sorts the failures of the stub engine; it was the red run of the tests-first step and is green now), `sync:sim:run -- <first seed> <count> [quick|folders]` (the long run of the random scenarios against the real engine), `sync:conformance:docker` (build the image, run the suite against the container), `sync:req-check` ([script](../scripts/sync-req-check.mjs): every requirement is named
in a test), `sync:mutants`, `sync:fuzz -- <target>`, `sync:reference:setup`,
`sync:reference:vectors`. CI: [sync.yml](../.github/workflows/sync.yml); the two gates before real notes (sharded mutation
testing and the long simulation) run from [sync-gates.yml](../.github/workflows/sync-gates.yml) on a push to
the gates/run branch, merged by [sync-gates-summary.mjs](../scripts/sync-gates-summary.mjs).
The second gate run and the regression of seed 23390 are tracked in
[docs/road/sync.md](../docs/road/sync.md); its frozen scenario tests
are [gates_regressions.rs](sim/tests/gates_regressions.rs).

The exact byte format is appendix "Точный формат v1" of the plan; the Python reference and the Rust
code must agree with it byte for byte.

Stage report with the red run and open questions for review: `sync-e1-report.md` (local archive).

Running your own server: [server/README.md](server/README.md) and
[server/docker-compose.yml](server/docker-compose.yml).

## Maps of the crates

- [Core](core/MAP.md) — cryptography and the engine; [Merging and conflicts](core/src/engine/MAP.md)
- [Server](server/MAP.md) — files of the server, plans, signup, deletion of a space
- [Client](client/MAP.md) — sign-in and requests
- [Conformance](conformance/MAP.md) — how the suite starts a server
- [Simulation](sim/MAP.md) — files of the simulation and its invariants
