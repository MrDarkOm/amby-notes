# Amby — Next version

## Maintenance

- Dependencies updated within their ranges to clear the production audit (cross-spawn, DOMPurify, ws and the lint tooling).
- The parallel-writers CLI test lets each MCP session wait up to 60 s for the vault, so a slow CI runner no longer fails it.
