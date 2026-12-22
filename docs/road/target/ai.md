# AI: what is left

> 20 December 2026 · Use 51 and M11 for current provider and access checks. Z02 and Z03 hold future panel and agent work. The list below is historical.

Plans: [../ai-stage-1-plan.md](../ai.md), [../ai-provider-connections-plan.md](../ai.md),
[../ai-harness-plan.md](../ai.md). Done: a panel with saved conversations, AI that only reads,
provider connections (API, Codex, Claude Code CLI), settings migration with a backup, model catalogs.

## Checks for the owner

- Claude Code sign-in (OAuth) and a turn on a real account; robustness of the note access boundary against a trap note.
- Stage 6 of the connections plan ("Chat and release") was confirmed by tests on 2026-12-22; only the real account above is left.

## Next stages

1. A menu over the selection and `/ai`: the result as a preview, the user inserts it.
2. Vector search (optional, local embeddings).
3. Writing through the agent plan H: action registry, log, permissions, rollback (packages H-10…H-24). Not started;
   details in `ai-harness-plan.md`, `ai-harness-orchestration.md`, `ai-harness-acceptance.md`.

## Codex, later and separately

- An OS sandbox around the Codex process.
- Installing Codex with a button (official release, signature check).
- Showing account limits.
