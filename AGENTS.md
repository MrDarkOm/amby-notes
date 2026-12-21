# Amby Notes — agent entry point

Amby is a local-first desktop knowledge workspace: Tauri 2 / Rust, React 19 /
TypeScript / Vite, Zustand, Tiptap 3 and CodeMirror 6. Users own their Markdown
and attachments. SQLite is rebuildable; durable sidecars and recovery data are not.

## Language and token efficiency

- **User input:** the owner writes in Russian. Understand it directly; do not
  translate it back.
- **Work:** reasoning, plans, tool calls, code, code comments, commit messages,
  docs, maps, instructions and `updates/` notes are strictly English. Russian is
  only an app interface language (`src/locales/`, quoted UI strings).
- **Replies to the owner:** only clarifying questions and the final summary or
  report are in Russian. Keep them brief and structured to save Cyrillic tokens.

## Owner task board

For scheduled Amby work, the owner's local Amby task board is the source of truth
for priorities, dependencies, claims and manual acceptance. Read card 00 and the
assigned card including owner comments. On dev follow the
[board workflow](docs/road/agent-tasks.md). Use the review 20.12 note only as a fallback.
Never infer permission to deploy or release from a status or a checklist.

## Read progressively

1. Read this file, then choose the relevant route in [MAP.md](docs/ai/MAP.md).
2. Read only that area's `MAP.md`, the implementation, and nearby tests. For a
   cross-layer task, follow the linked boundary maps. Paths in maps are relative
   to the map containing the link.
3. Before editing, read the applicable sections of
   [detailed guidelines](docs/ai/agent-guidelines.md). Before persistence, indexing,
   frontmatter, serialization, rename/move, history or trash changes, also read
   [vault format](docs/vault-format.md) and
   [Markdown compatibility](docs/markdown-compatibility.md).
4. Search narrowly with `rg` / `rg --files`. Do not bulk-load all maps, docs,
   fixtures, generated bindings, lockfiles, or archived plans. Broaden the search
   when the selected route is insufficient. Maps describe ownership, not every
   function; confirm behavior in code and tests.

## Boundaries that always apply

- Frontend filesystem I/O goes through `src/lib/storage.ts` → `src/lib/storage/`
  → Tauri commands. Browser development uses a limited localStorage adapter.
- Extend focused hooks and Zustand stores; keep `workspace.tsx` a facade and
  avoid parallel state in the orchestration component. Rust owns vault paths,
  atomic writes, watching, migrations, history, trash and indexing.
- Never hand-edit `src/lib/bindings.ts`. IPC/type changes require Specta
  annotations and `npm run rust:test` to regenerate bindings in the same batch.
- Preserve unknown content, BOMs and line endings. In Live Preview an unedited block is
  written as the bytes it was read from and only an edited block is rewritten; a block
  that cannot be rewritten without loss is kept as its source text. Keep autosaves serialized,
  recovery until successful save, and external edits as conflicts when dirty.
  Use existing atomic/no-replace writes, snapshots and restorable deletion paths.
- Never silently change user frontmatter IDs or other apps' metadata. Persistent
  migrations need versioning, preflight, backups, completion detection, outcome
  recording and rollback. Never treat all of `.amby/` as a disposable cache.
- Visible strings belong in `src/locales/<language>.ts`, in every language;
  static visuals belong in `src/themes/`. Use `IconValue` for encoded icons.
- Errors, warnings, conflicts and confirmations follow [notice rules](docs/notices.md):
  one level, one place, at most one announcement; no raw error text, no new native dialogs.
- Keep Tauri permissions narrow and vault paths canonicalized. Never commit
  secrets, vault contents, recovery data, `dist/` or Cargo targets.
- Preserve unrelated working changes. Start feature/fix work from `dev`.
- Use `npm run promote -- beta|main`. Beta takes dev's agent instructions and maps, main is product-only, and plans/audits stay on dev.
- Freeze beta after its first tag and raise dev's version as part of the authorized cycle. Fix on dev first and cherry-pick onto beta. Follow the [frozen-beta rules](docs/ai/agent-guidelines.md#frozen-beta-release-flow).
- Bring any beta-first fix back to dev immediately with `git cherry-pick -x` and focused tests.

## Finish each batch

- Update `updates/upd_next.md` (in English) for every meaningful change, including
  docs and tooling. Preserve accumulated entries. Do not bump versions routinely.
- Format touched files with Prettier / Rustfmt. Run `npm run docs:check` when
  changing maps, entry points or mapped paths. Checks match the change, not the
  repository: run `npm run build` plus the tests that cover what changed (typecheck,
  lint, the focused Vitest/e2e/cargo tests). Rust changes also require the focused
  Rust tests; backend-heavy changes require strict Clippy. Do not run the full
  `npm run verify` per batch — CI runs it on every push to `dev`, and it runs
  locally once when changes are gathered for a release (owner's decision,
  2026-12-08). Report failed or unavailable checks accurately.
- Storage/IPC/windowing/watcher/dialog changes need targeted browser and native
  testing. Tauri configuration, plugins, permissions, IPC, packaging or updater
  changes also need a native build, or an explicit reason it could not run.
- An explicit request to **commit and push accumulated changes** authorizes
  delivery at the current version. Read the
  [release rules](docs/ai/agent-guidelines.md#public-change-log-and-cumulative-releases)
  before versioning or committing. Push, promotion, tags, publication and
  version raises each require the owner's explicit authorization.
- When ownership, entry points or contracts change, update the nearest map in
  the same batch. Keep this file small; put details in maps/contracts. Claude Code
  and Gemini CLI import this file from their root adapters.
