# Detailed repository guidelines

Read only the sections relevant to the current change. The compact entry point is
[AGENTS.md](../../AGENTS.md); file ownership and navigation live in [MAP.md](MAP.md).
These rules were moved from the original root guide, not replaced by the maps.

## Product and Architecture

Amby Notes is a local-first Tauri 2 desktop knowledge workspace with a React 19, TypeScript, and Vite frontend and a Rust backend. Markdown files and attachments in the selected vault are user-owned source data; SQLite is rebuildable; `.amby/` also contains durable property sidecars and recovery data, so never treat the entire directory as disposable.

- The frontend must not access the desktop filesystem directly. Route I/O through `src/lib/storage.ts`, which uses Tauri IPC in the desktop app and a `localStorage` fallback in browser development.
- `eslint.config.js` enforces the import boundaries: native I/O and generated bindings only in the storage layer, no `src/components` imports from `src/lib`, no app internals in `packages/plugin-api`. Keep production imports within these boundaries without per-file exceptions.
- The rich editor is Tiptap 3/ProseMirror; the source editor is CodeMirror 6. A note enters Live Preview when saving it without an edit gives the same bytes and rewriting any of its blocks in the editor's own form would change only the spelling; every top-level block keeps its source text until it is edited. A block the editor would change by rewriting it (a code fence with more than a language, emphasis it spells differently) is kept as its source text and never rebuilt; a link definition or mixed line endings keep the note in Source mode. The contract is [Markdown compatibility](../markdown-compatibility.md).
- Zustand stores and focused hooks own workspace state. Extend the relevant store or hook instead of reintroducing parallel state in `workspace.tsx`.
- The Rust backend owns vault scoping, atomic writes, history/trash, filesystem watching, bundle/layer operations, frontmatter handling, and the rebuildable SQLite index.

## Project Structure

- `src/components/workspace/` contains workspace UI, editors, panels, tabs, tree/search/tag views, mutations, and Zustand stores.
- `src/components/workspace/tiptap/` contains the rich-editor schema, extensions, Markdown parser/serializer, opaque preservation nodes, menus, and compatibility fixtures.
- `src/components/ui/` contains reusable Radix/shadcn-style primitives.
- `src/lib/` contains IPC/storage boundaries, generated bindings, i18n bootstrap, diagnostics, queues, recovery drafts, AI helpers, and shared utilities.
- `src/locales/resources.ts` registers the dictionaries in `src/locales/`, one per language.
- `src/themes/` owns application CSS, built-in themes, palettes, portable theme validation, and appearance preferences.
- `src-tauri/src/` owns desktop integration and IPC commands. Vault, index, bundles and database services live in [amby-core](../../crates/amby-core/src/MAP.md).
- `docs/` records executable product contracts, especially `vault-format.md`, `markdown-compatibility.md`, `themes-and-localization.md`, and `engineering.md`.
- `updates/` is the public, cumulative change log directory containing per-version release notes (e.g. `updates/upd_<version>.md`) and unreleased changes (`updates/upd_next.md`). Keep release-engineering instructions in `docs/update-system.md`; do not mix operational secrets or internal release steps into the public change log.
- `public/` stores static web assets. `dist/` and `target/` and `sync/target/` are generated output and must not be committed.

## Development and Verification Commands

Use Node.js 20.19+ or 22.12+ and npm 10+.

- `npm install` installs dependencies and activates Lefthook through `prepare`.
- `npm run dev` starts browser-only Vite development; Tauri-only behavior is unavailable and storage uses the web fallback.
- `npm run tauri dev` runs the complete desktop application.
- `npm run build` runs TypeScript checking and creates the frontend production bundle.
- `npm run verify` is the full gate, run in CI on every push and locally before a release; see `package.json` for its current expansion. `npm run verify:fast` is a shorter development gate.
- `npm run test` runs the Vitest suite once; `npm run test:watch` runs it interactively.
- `npm run lint`, `npm run format:check`, and `npm run knip` run focused frontend checks. A test that reads the sources uses `readSources` (`src/lib/read-sources.test-support.ts`), never `import.meta.glob`: Knip counts every file such a pattern matches as used.
- `npm run rust:check`, `npm run rust:clippy`, `npm run rust:fmt`, and `npm run rust:test` run focused Rust checks.
- `npm run tauri build` creates production desktop bundles.

Match checks to the change: `npm run build` plus the typecheck, lint and focused tests that cover what changed. After Rust changes, run the focused Rust tests (`npm run rust:test` when IPC types or bindings change); run strict Clippy for backend-heavy changes. Do not run the full `npm run verify` for each batch: CI runs it on every push to `dev`, and it runs locally once when the accumulated changes are prepared for a release (owner's decision, 2026-12-08). Use targeted manual testing in both `npm run dev` and `npm run tauri dev` when storage, IPC, windowing, filesystem watching, dialogs, or desktop behavior changes.

After every completed implementation batch, run `npm run build` and record the result. Documentation-only changes still require the build so the handoff always describes a verified repository state. When Tauri configuration, plugins, permissions, IPC, packaging, or updater behavior changes, also run an appropriate native build or explain exactly why it could not be run.

## Generated IPC Bindings

`src/lib/bindings.ts` is generated by the Rust `specta_export::export_bindings` test and is excluded from manual linting. Never edit it by hand. Add `#[specta::specta]` to exposed Tauri commands, run `npm run rust:test` whenever a command or IPC type changes, and commit the regenerated bindings in the same change. CI rejects stale bindings: after `rust:test` regenerates the file in a clean checkout, `git diff --exit-code -- src/lib/bindings.ts` must find no difference (`bindings:check` alone compares the regenerated file with itself there).

## Coding Style and Boundaries

Use TypeScript, React function components, existing local patterns, and the @/ import alias. Use kebab-case component filenames and PascalCase exported components. Prefer Tailwind utilities and `cn()` from `src/lib/utils.ts` for conditional classes.

Keep reusable primitives in `src/components/ui`, workspace behavior in `src/components/workspace`, editor-format logic in `src/components/workspace/tiptap`, and filesystem/domain behavior in the relevant Rust module. Keep `lib.rs` focused on Tauri state, command boundaries, and registration rather than growing domain implementations there.

Folder selection opens a `folder` workspace tab rendered by `folder-view.tsx`; derive its cards, counts, and properties from the current `TreeItem` hierarchy instead of reading the filesystem or creating a second folder-state model. Folder icon changes use the shared `EmojiPickerPanel`, `IconValue`, and view-state icon overrides, exactly like note icons.

Rendered tags and wiki links may expose editor-only controls such as unlink-on-hover, but the resulting mutation must replace the mark/node with ordinary text without changing the visible label. Keep these controls out of serialized Markdown and preserve normal click navigation outside the control.

The repository has been normalized to consistent Prettier and Rustfmt standards (with revisions tracked in `.git-blame-ignore-revs`). Maintain clean formatting: format touched frontend files with Prettier and touched Rust files with Rustfmt. `npm run format:check` and `npm run rust:fmt` are enforced as clean gates. Lefthook runs ESLint fixes and Prettier on staged frontend files.

## Browser engines

Amby is not a browser app: it runs in the system web engine of each platform. macOS uses WKWebView, whose WebKit is the Safari version of the user's macOS (the minimum is macOS 13, `minimumSystemVersion` in `tauri.macos.conf.json`, because older Safari lacks `color-mix()`, UI-06). Windows uses WebView2 (evergreen Chromium). Linux uses WebKitGTK (`webkit2gtk-4.1`, building on Ubuntu 22.04). The oldest WebKit is the real constraint.

- Baseline "widely available" web features are fine to use.
- Newer features need feature detection (`@supports`, `CSS.supports`, `'x' in obj`) and an equivalent fallback that keeps behavior on all three engines.
- Never replace an existing library (Radix, motion, floating positioning, virtualization) with a platform feature that is missing in WebKitGTK or older Safari.
- Do not add polyfills that bring new dependencies.
- Chrome-only features (built-in AI, interest invokers and similar) are out.
- `::-webkit-scrollbar` works in every engine we ship. Standard `scrollbar-color` / `scrollbar-width` make Chromium ignore `::-webkit-scrollbar` and change the look on WebView2, so do not add them casually.
- Enter in our own key handlers goes through `isEnterKey()` from `src/lib/keyboard.ts` so the Enter that commits an IME composition (WebKit sends it with `isComposing=false`, `keyCode` 229) never fires an action. ESLint enforces this; Tiptap/ProseMirror and CodeMirror keymaps handle composition themselves.

## Localization and Themes

Do not hard-code user-facing text in TSX. Add the Russian source string and every supported translation under the same stable dotted key in the 13 dictionaries in `src/locales/`. Use the plural forms of each language. `src/lib/i18n.ts` initializes i18next and loads dictionaries on demand. `src/lib/localization-guard.test.ts` enforces this boundary.

Static visual definitions belong under `src/themes/`, not in components. Components consume theme tokens and may use only local behavioral/layout styling. Imported `.amby-theme.json` themes are validated data: never execute theme CSS or JavaScript, allow remote resources, or let an import overwrite an existing or built-in theme. Preserve the token allowlist and format version; `src/lib/theme-boundary.test.ts` guards component boundaries.

Workspace icons may be native emoji, encoded Lucide values, or cropped raster data URLs. Create and parse encoded values through `src/components/workspace/icon-values.ts`, render them through `IconValue`, and keep picker palettes and shadow-DOM styling under `src/themes/`. Do not render encoded icon strings directly as text.

## User-Facing Notices

Anything that tells the person about an error, a warning, a conflict, an event or the result of an action follows
[the notice rules](../notices.md). Before adding or changing one:

- Pick its level (`danger`, `decision`, `warning`, `info`, `success`) and its single place: under the element for an
  answer to an action, the note card for an open note, the notification centre for everything else, an in-app
  confirmation window only for an irreversible request.
- Announce only `danger` and `decision`, once: the self-opening note stack or a toast, never both.
- Show text from the locale dictionaries keyed by an error code; never render `error.message` or a server string.
- Ask with `confirm()` (a question in [confirmations.ts](../../src/lib/confirmations.ts)); a message goes to its place (the line under the tree, the notification centre by `useAppNoticesStore`). Do not add `confirmAction`, `showErrorMessage`, `window.confirm` or `window.alert` calls (the port no longer has them), or new ad-hoc toast hosts.
- Take level colours and icons from the theme tokens and the shared level component, not from `amber-*` classes.
- A swallowed error carries a comment saying why and a `logger` call with its code; never silence a data problem.
- `src/lib/notice-rules-guard.test.ts` enforces these over all of `src`: no `.message` / `String(error)` outside `logger` and its short list of exceptions (each with a reason), no system dialogs, no silent `.catch(() => {})` / `catch {}` without a comment, no palette colours in notice places, one toast host. When it fails, follow its message; add an exception only for a boundary adapter or a dictionary of our own, with the reason.
- Test that the notice appears in its place, is announced at most once, does not duplicate and leaves with its cause.

## Data-Safety and Compatibility Rules

- Treat Markdown and attachments as the source of truth; the SQLite index must always remain rebuildable.
- Custom note properties keep their values in the note's frontmatter and their presentation in `.amby/properties/` (groups, marks, layout; see `docs/vault-format.md`); the SQLite property table is only a rebuildable cache. `.amby/properties.json` is the old format: the app only reads it (`property_store.rs`) to carry the values over and never writes it.
- Keep `.obsidian/`, `.git/`, `.trash/`, `assets/` (runtime vault directory), and `.amby/` out of note indexing. Never silently mutate another application's metadata.
- Preserve unknown Markdown, YAML, HTML, Canvas, and Excalidraw content. Add or update round-trip fixtures before admitting new syntax to Live Preview; if rewriting a block would lose anything, the block must be kept as its source text (or the note Source-only).
- Amby columns serialize as invisible `amby:columns` HTML comments around ordinary Markdown. Preserve those markers, column order, explicit widths, empty blocks, and byte-exact round trips when changing drag, resize, parsing, or serialization.
- Preserve UTF-8 BOMs and line endings. Use the established atomic-write and no-replace creation helpers; do not replace them with direct truncating writes.
- Serialize autosaves per file, keep recovery drafts until a filesystem save succeeds, and do not let stale saves clear newer dirty state.
- Treat external edits as conflicts when local changes are unsaved. Never silently close or overwrite an externally changed/deleted open document.
- Snapshot existing text before replacement or link refactors. Deletes go to vault-local `.amby/trash/` and must remain restorable.
- Persistent-data migrations require a version, read-only preflight, backup/recovery point, idempotence or completion detection, outcome recording, and documented rollback. Never silently rewrite user-managed frontmatter IDs.
- Never change the shape of an existing key or file in place. Several Amby builds share one app-data folder, and an older build that finds a known key in an unknown shape treats it as damaged and writes its defaults back. An incompatible format goes under a new key or into a new file, and the old one is left as it was for the builds that still read it (the AI connections moved this way into `ai-connections.json`). Split other settings into their own files only for a concrete reason, such as user content that is costly to lose or frequent writes that conflict, because every split is a migration with all of the requirements above.

Consult `docs/vault-format.md` and `docs/markdown-compatibility.md` before changing persistence, indexing, frontmatter, editor serialization, rename/move behavior, history, or trash semantics.

## CLI, MCP and AI panel parity

The CLI, MCP and the desktop AI panel offer the same capabilities. When adding or changing a CLI command or flag (`crates/amby-cli/src/help.rs`) or an MCP tool (`tool_set`, `mcp*.rs`), add the counterpart on the other surface, or record an exception with a reason or a known gap in `crates/amby-cli/src/parity.rs`. `cargo test -p amby-cli parity` fails with the exact row to add. A new MCP write tool also needs a row in `crates/amby-core/src/ai_proposals/tool.rs` `POLICIES` (approval kind: `content`, `structural` or `always`; scope) so the panel offers it as a proposal, or an entry with a reason in `ai_tools::PANEL_EXCEPTIONS`. See [the CLI contract](../cli.md#parity).

## Testing Guidelines

Vitest runs `src/**/*.test.{ts,tsx}` and `tests/**/*.test.{ts,tsx}` in a Node environment by default; component tests opt into `happy-dom`. See `vitest.config.ts`. Add focused colocated tests for stores, mutations, parsers/serializers, queues, themes, and other pure logic. Rust unit tests live beside their modules and should cover filesystem success, failure, collision, rollback, and recovery paths.

For Markdown/editor changes, add a focused round-trip test or fixture and verify both acceptance of lossless syntax and rejection of lossy syntax. For persistence changes, test failure boundaries and confirm the original file remains intact. Component tests exist under `tests/component/` and beside components; simulated DOM tests do not replace targeted manual browser and native WebView verification.

## Security and Permissions

Keep Tauri permissions narrow in `src-tauri/capabilities/default.json`. Vault access is granted dynamically for the selected canonical vault; do not add broad static filesystem scopes. The asset protocol ignores Tauri's asset scope: `src-tauri/src/asset_protocol.rs` decides per request. Validate and canonicalize paths through the existing vault guards, and treat filesystem access, asset protocol scopes, imported themes, AI credentials, and external URL/path opening as security-sensitive.

Capabilities restrict only core and plugin commands. App commands have no separate permission manifest, so every window, including detached note windows, can call every registered app command. Each command therefore validates its own input: vault paths through `paths::guard`, web addresses through `parse_web_address`, openable files through the attachment allowlist in `src-tauri/src/commands/external.rs`. Never pass a raw frontend string to `std::process::Command` or a system opener.

Do not enable `app.security.freezePrototype` as it stands: on 2026-11-15 a bundle with `Object.prototype` frozen (exactly what Tauri injects) failed all 103 browser tests at startup, because d3-color assigns `prototype.constructor` while loading. Instead, keep records keyed by user data (property, tag, folder or option names) in a `Map` or an `Object.create(null)` object. Never write `obj[userKey][x] = …` on a plain object: a key of `__proto__` would change `Object.prototype` for the whole app.

Do not commit vault contents, `.amby/` metadata, secrets, generated bundles, machine-specific files, or local recovery data.

## Git and Review Workflow

Use short conventional commit subjects such as `feat:`, `fix:`, `refactor:`, `test:`, `docs:`, and `chore:` with imperative, specific wording. Start feature and fix work from `dev`, promote completed work `dev` → `beta` → `main`, and avoid mixing unrelated cleanup with functional changes.

Pull requests should include a concise summary, risk or data-format impact, verification commands and manual scenarios, linked issues when applicable, and screenshots or recordings for visible UI changes. Call out generated binding updates, permission changes, migrations, compatibility changes, and any check not run.

## Public Change Log and Cumulative Releases

The `updates/` directory contains mandatory release data, not an optional summary. Release notes for each version are stored in their own file (`updates/upd_<version>.md`), and unreleased changes accumulate in `updates/upd_next.md`. Update `updates/upd_next.md` in the same working batch as every code, UI, configuration, documentation, dependency, security, reliability, performance, or developer-workflow change.

- Add new entries to `updates/upd_next.md` while work accumulates. Do not change the application version during ordinary implementation, fixes, reviews, test retries, or intermediate checkpoints.
- Write concise, polished English release notes that can be shown directly to users (owner's decision, 2026-11-17: everything in the repository is written in English; Russian is only an app interface language). Describe the visible benefit or corrected behavior and avoid raw commit hashes, temporary debugging details, or claims that were not verified. Entries accumulated in Russian before 2026-11-17 stay as they are and are translated when they are condensed at release.
- Keep one entry per meaningful outcome rather than one entry per edited file. Preserve already accumulated entries and revise them when later work changes the final behavior.
- Style of a released `upd_<version>.md` (owner's decisions 2026-10-16 and 2026-12-11; skeleton and rules in `updates/TEMPLATE.md`; the release workflow builds the GitHub release text and the in-app update text from that file after `updates/release-download.md`, the download table and one-line terminal installs placed at the top, whose URLs and installer list it fills in for the channel; it also attaches `scripts/install/install.sh` and `install.ps1` to the release): one or two sentences of what the version is about; `## Highlights` with three to five bold-led highlights; anything a user must know before updating as a `> **Important…**` quote; `## What's new` with one `###` sub-section per area; `## Fixes` kept separate from new things; `## Security` if any; `## For developers` last and short. No emoji in headings. Short enough to read in a minute: group related changes, about four areas of four or five bullets. One or two lines per bullet, a **bold lead** when it helps scanning. Entries in `upd_next.md` may be longer while work accumulates; they are condensed into this style at release.
- An explicit request to **commit and push accumulated changes** authorizes delivery at the current version. Review the complete diff. Run `npm run version:check`, `npm run verify`, and `npm run build` before committing a release batch. Include native packaging verification for desktop changes. Commit and push after the checks pass or the owner explicitly accepts a named failure.
- Before a beta promotion, curate the pending notes into a dated `updates/upd_<version>.md` for dev's current version. GitHub Releases and the in-app updater use those versioned notes. Keep the notes for that version on beta through its final release.
- Whoever curates those notes also writes the "What's new" page of the version in the same batch, before the beta promotion: an entry at the top of `RELEASES` in `src/components/workspace/whats-new/releases.ts`, and its texts in every file of `src/locales/whats-new/` (short, for a person who does not program; Russian first, then the other languages). The owner approves the Russian text. The page opens by itself only in a build whose version has an entry, so a version without one opens nothing. An older release keeps only its summary.
- When the authorized beta cycle raises dev's version, increment the patch once and start a fresh `updates/upd_next.md` for the next cycle. Synchronize `package.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`, `crates/amby-cli/Cargo.toml`, and the corresponding lockfile entries atomically. Major or minor changes require explicit authorization. Use the same version on retries.

### Frozen beta release flow

The owner's decision on 2026-12-12 gives each channel its own version. For example, stable is `0.1.9`, beta is `0.1.10-beta.N`, and dev is `0.1.11-dev.N`. The branch's version files use its plain number. Tags add the applicable channel suffix.

1. With the owner's authorization, run `npm run promote -- beta` and tag `v<version>-beta.1` on beta. Beta freezes at that version and takes fixes only. As part of the authorized cycle, immediately raise the package version on dev to the next patch.
2. Never merge dev into a frozen beta. Bring fixes across with cherry-picks. The promotion command refuses when dev's version is greater and beta's final tag is absent. Never merge beta into dev, because the merge could carry back deletions of plans and audits.
3. When authorized to release, run `npm run promote -- main` to promote beta and tag `v<version>` on main. The final tag opens the next beta promotion. Additional beta tags use `v<version>-beta.N` on beta.
4. Preview a Dev tag with `npm run release:dev` and use `npm run release:dev -- --push` only with authorization. It tags `v<version>-dev.N` on dev and refuses a version that already has a beta or stable tag. Raise dev through the authorized cycle first.

Push, promotion, tagging, publication and version raises each require the owner's explicit authorization. The authorized beta cycle includes the dev version raise after the first beta tag. The release workflow checks that the tag belongs to its channel branch. When a tag triggers automatic publication, obtain authorization for publication before pushing the tag.

Beta carries the instructions and maps for its code version. The promotion takes dev's copies of those files and skills. Plans, audits and other dev-only paths stay on dev. Main is product-only and drops both path groups. Keep the groups in [scripts/dev-only-paths.txt](../../scripts/dev-only-paths.txt).

### Fixes during the beta freeze

- Fix on dev first, where CI verifies the change and the fix stays in the forward history. Use a temporary beta worktree to run `git cherry-pick -x <hash>` and the focused tests on beta. Remove the worktree afterward so promotion can check out beta. Avoid a permanent beta worktree or using `git stash` to switch branches.
- Give each backportable fix its own atomic commit with the fix, its tests and the beta version's release note. Include the map line the fix changes if applicable. Keep unrelated refactoring, plans, audits and the divergent `updates/upd_next.md` in separate commits.
- Fix directly on beta when the affected code is gone from dev or a cherry-pick conflicts too heavily. Record in the fix commit what was done on dev. If a bug was found and fixed on beta first, immediately bring only the fix to dev with `git cherry-pick -x <hash>` and run the focused tests there. Resolve a small conflict and continue. If the code was rewritten and the conflict is large, abort the cherry-pick and bring over the test first. If it fails on dev, fix the problem there. If it passes, record that dev already covers the bug. Record the outcome in the commit or report.
- Before every promotion to beta, run `git cherry -v dev beta` and account for each `+`. It lists beta patches without an equivalent patch on dev. A conflict resolution, a release-note change or a promotion-related commit can legitimately remain unmatched.
