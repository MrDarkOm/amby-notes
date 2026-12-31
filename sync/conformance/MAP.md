# Sync conformance map

The whole workspace, its commands and rules: [sync map](../MAP.md).

The protocol is appendix Б of the plan (decisions П1–П41). The suite starts a server in the process
(`AMBY_SYNC_URL` unset) or goes to the address in `AMBY_SYNC_URL`, creating users through
`AMBY_SYNC_ADMIN_CMD`; tests that move the clock, restart the server or read its data directory
always use their own server in the process. Stage report with the red run, the implementation and the
mutation run: `sync-e2-report.md` (local archive).
