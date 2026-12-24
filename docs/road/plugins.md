# Plugins section and plugin store: plan

> 20 December 2026 · The store and developer workflow are implemented. Installed-client checks belong to 51, M03 and M10. The following dated material is design history.

Status: plan, 2026-12-06. Owner decisions are final; do not re-ask them.

## Owner decisions

- **Modules** are built into the app: they can be switched off, never removed (as today).
- **Plugins** get their own Settings section, below Modules. Same layout as Modules: a list
  with on/off switches on the left, the selected plugin's settings on the right.
- Where Modules has the preset picker, Plugins has a **Plugin store** button. The store lists
  the plugins available for download; an installed plugin can be **removed**.
- The first plugin is the **Creative Workshop** (`amby.creative`, publisher Amby). It is
  really downloaded: its code leaves the app bundle and comes as a signed package.
- Removing a plugin removes only its code and its buttons. The user's works, scenes, sheets
  and other files stay in the vault untouched; reinstalling brings everything back.
- **Presets manage plugins** like modules: a preset remembers which plugins are on. A preset
  that names a plugin that is not installed shows it as "needs download" instead of failing.

## Architecture

The existing package pipeline is reused: catalog (`package-manager/catalog.ts`), validator,
Rust staging/verification/atomic publish (`package_manager.rs`), install flow
(`use-module-install-flow.ts`). Third-party execution stays off
(`INSTALLED_MODULE_EXECUTION_ENABLED`); what is new is a **trusted official** path:

- A package runs in the main renderer only if its manifest is signed with the official Amby
  key (`amby-official-2026-11`), its checksums match, and its `kind` is `official`.
  Anything else is refused exactly as today. Community plugins still need the sandbox
  (docs/road/modules.md §7) before they can run.
- The Workshop imports many app internals (155 files use `@/…`). The package is therefore
  built from this repository for one exact app version (`minAppVersion = maxAppVersion`),
  with React and the app's shared modules marked external and provided by the host at run
  time through a shared-module registry. Each app release publishes a matching Workshop
  package as a release asset; the store offers only the version that matches the app.
- Loading: the verified entry is read through Rust and imported from a `blob:` URL, so the
  CSP gains `blob:` in `script-src` only (no `unsafe-eval`, no remote origins).
- Development (`npm run tauri dev`, browser dev) loads the Workshop from source, no download.
- Rust-side Workshop logic (vault format, MCP/CLI workshop tools) stays in the app: the format
  is part of the vault contract, not of the plugin.

## Stages

1. **Plugins section and store UI — done.** Separate plugin registry; Workshop moves from
   `MODULE_REGISTRY` to it (`plugin: true`); Plugins section with list, switches, settings pane,
   remove action; store dialog with install; installed/enabled state stored globally, presets
   include plugins.
2. **Shared-module bridge and package build — done.**
   - Host shared-module registry (`src/lib/modules/host/shared-modules.ts`) exposes React,
     `react-dom`, `react/jsx-runtime`, UI kit, Zustand stores (including the 4 shared Creative
     stores), i18n, and `@/…` modules imported by `src/components/workspace/creative/**`, with an
     AST drift-check test (`shared-modules.test.ts`).
   - Vite library package builder (`scripts/build-creative-package.mjs`, wired into
     `scripts/build-plugins.mjs` / `npm run build:plugins`) bundles `creative-module.tsx` into a
     signed `amby.creative-<version>.amby-pkg` with `minAppVersion = maxAppVersion = appVersion`,
     SHA-256 checksums, Ed25519 signature (`loadSigningKeyHex()`), and zero remaining bare imports.
   - Catalog entry (`src/lib/modules/package-manager/catalog.ts` + `creative-package-meta.json`)
     points at the current app version's release asset with real measured sizes.
   - Release workflow (`.github/workflows/release.yml`) builds, verifies, uploads, and re-verifies
     `amby.creative-<version>.amby-pkg` before publishing a release, failing the release if missing
     or unsigned.
3. **Trusted official loader — done.**
   - `INSTALLED_MODULE_EXECUTION_ENABLED` stays `false`; a narrow allow-listed official path
     (`TRUSTED_OFFICIAL_RENDERER_MODULES = ["amby.creative"]`, enforced identically in Rust and TS)
     verifies Ed25519 signature, SHA-256 checksums, `kind === "official"`, allow-list id, and exact
     app version range in both Rust (`read_verified_official_module`) and TypeScript
     (`evaluateTrustedOfficialPackageExecution`).
   - `ModuleHost` reads the verified bundle through Rust, installs the shared-module registry,
     imports `index.js` from a revoked `blob:` URL (CSP updated to `script-src 'self' blob:` only),
     activates through the module host, posts one `warning` notice on failure without breaking the
     app, and skips plugins in safe mode.
   - In packaged desktop builds, the Plugin Store and preset install flow download, stage, verify,
     and publish via Rust (`installCatalogModule` / `use-module-install-flow.ts`), and Remove
     deletes package files via `uninstallModule` while keeping vault files intact; development
     builds retain source loading and Stage-1 bundled behavior.
   - Packaged `vite build` excludes all Creative Workshop UI components (`CreativePanel`,
     `CreativeSettings`, `ProjectPage`, `DossierFrame`, `CreativeNoteTrail`, `CreativeNoteProvider`
     — 125 modules, ~286 kB removed from the main bundle) via the `dev-creative-source.ts`
     virtual-stub seam in `vite.config.ts` and `creative-surfaces.ts`.
4. **Migration and install prompts — done.**
   - Legacy `amby.creative` (`source: "builtin"`) entries in `modules.json` migrate in packaged
     builds to `needsDownload: true` without losing metadata (unchanged in development builds),
     and workspaces enabling `amby.creative` keep it in `workspace.json` without activating it
     until downloaded.
   - Settings → Plugins shows such plugins as "Needs download" (`Нужно скачать`) with a one-click
     Download button that runs the Stage-3 download/verify/publish flow and activates the plugin.
   - Opening a workspace that expects a not-downloaded plugin posts one `warning` notice per app
     session (`plugin-download-notice.ts`) with a Download action; dismissing it suppresses repeats
     until the next app version.
   - Presets naming an uninstalled or not-downloaded plugin show the "Needs download" label in both
     the preset picker / active preset banner and the missing-modules install dialog, and run the
     install flow before applying the preset.
   - Opening Workshop pages while the plugin is missing, needs download, disabled, or failed shows
     `ModuleRequiredFallback` / `CreativePluginRequiredFallback` with Install or Enable, keeps the
     raw-source toggle and file-preserved guarantee, and leaves vault files as ordinary files and
     folders.
5. **Contribution-point separation — done.**
   - Removed every static import of `src/components/workspace/creative/**` from app code outside
     that folder (except the dev-only loader `src/lib/modules/host/dev-creative-source.ts`, stubbed
     to `null` in `vite build`, and tests), enforced by `creative-isolation-guard.test.ts`.
   - Removed the temporary `creative-surfaces.ts` bridge and all 4 Workshop-owned stores from
     `shared-modules.ts`; Workshop stores now live strictly inside the plugin package.
   - Moved `entity-names.ts` / `entity-names-context.ts` into the plugin and started catalog sync
     via an imperative background task (`project-catalog-sync.ts`) on `ModuleHost`.
   - **Remaining release check:** owner native smoke check of downloading and loading the officially
     signed asset from a real release (requires the owner's Keychain signing key).
6. **Only plugins are packages — done.**
   - Replaced `scripts/build-modules.mjs` (`MODULES_TO_BUILD` placeholders for built-in modules) with
     `scripts/build-plugins.mjs` (`npm run build:plugins` → `dist-plugins/`), building and signing
     only downloadable plugin packages (`amby.creative`); updated `.github/workflows/release.yml` and
     `.gitignore`.
   - Replaced `OFFICIAL_BUILTIN_CATALOG` and the `CATALOG_RELEASE_TAG = "v0.1.4"` fallback in
     `package-manager/catalog.ts` with plugin-only `OFFICIAL_PLUGIN_CATALOG` while tolerating and
     rewriting legacy `module-catalog.json` files without deleting user files.
   - Removed hidden built-in module package controls (`MODULE_PACKAGE_CONTROLS_ENABLED`,
     `settings-package-manager.tsx`, `installBuiltinModule`, single-module install dialog paths, and
     29 unused locale keys). Built-in modules are always installed and cannot be uninstalled; legacy
     `modules.json` `uninstalled` entries are ignored for built-in modules and still honoured for
     plugins.
   - Added Rust and TypeScript staging refusal for built-in module IDs (`BUILTIN_MODULE_IDS` plus
     retired `amby.sync`), guarded by a cross-layer alignment test and Rust unit tests.

## Obsidian-style distribution (stages 7–9)

Owner decision, 2026-12-07: go all the way to the Obsidian model now. GitHub repositories
(public, owner account `MrDarkOm`): **`AmbyNotes-Plugins`** — the plugin registry (like
`obsidianmd/obsidian-releases`); **`AmbyNotes-CreativeWorkshop`** — the Workshop's code and
releases. Signing stays: every package is Ed25519-signed and verified in Rust (stronger than
Obsidian's one-time human review). Rust-side Workshop logic (vault format, MCP/CLI tools) stays
in the app.

7. **Remote registry, per-plugin releases, version ranges — done.**
   - Registry & repo formats (`PluginRegistryEntry`, `PluginRepoManifest`, `PluginVersionsMap`) in
     Rust (`package_manager.rs`, Specta-exported) and TypeScript (`package-manager/types.ts`,
     `package-manager/registry.ts`); unknown fields tolerated.
   - Narrow Rust networking commands (`fetch_plugin_registry`, `fetch_plugin_manifest`,
     `fetch_plugin_versions`) enforce a fixed HTTPS allow-list (`raw.githubusercontent.com/<repo>/HEAD/{manifest.json,versions.json}` and `MrDarkOm/AmbyNotes-Plugins/HEAD/plugins.json`), strict `repo` validation (`^[A-Za-z0-9-]+/[A-Za-z0-9._-]+$`), size caps, timeouts, HTTPS-only GitHub redirects, and JSON validation; `download_remote_package` and TS `installFromRemoteUrl` only accept `https://github.com/<repo>/releases/download/<version>/<id>-<version>.amby-pkg`. CSP `connect-src 'self'` unchanged.
   - Registry cache persisted in global app data (`plugin-registry-cache.json`) with a built-in
     offline/first-run snapshot (`amby.creative` → `MrDarkOm/AmbyNotes-CreativeWorkshop`); fetch
     failures fall back quietly (debug log only, no alarming notices) and never disrupt installed
     plugins.
   - Pure version selector (`selectCompatiblePluginVersion`) picks the newest SemVer version
     (including prereleases like `0.1.10-beta.2`) whose range contains the app version
     (`manifest.json` first, then `versions.json` for older apps).
   - Both Rust (`read_verified_official_module` / `validate_manifest_compatibility`) and TypeScript
     (`validateApiCompatibility` / `evaluateTrustedOfficialPackageExecution`) enforce
     `PLUGIN_API_VERSION = 1` (guarded by alignment test) with `minAppVersion ≤ app ≤ maxAppVersion`
     (optional `maxAppVersion`), treating packages missing `apiVersion` as exact-pin legacy only;
     `apiVersion` is included in `canonicalManifestBytes` when present so tampering invalidates
     the Ed25519 signature.
   - `build-creative-package.mjs` writes `apiVersion: 1`, keeps the exact pin
     (`minAppVersion = maxAppVersion = appVersion`), emits `manifest.json` and `versions.json`
     alongside `.amby-pkg` in `dist-plugins/`, and drops the static `creative-package-meta.json`
     size file in favor of showing `author · v<version>` in the store.
   - Plugin Store UI (`settings-plugins.tsx`) shows **Update** when an installed plugin has a newer
     compatible version, installing atomically over the existing version (with rollback support and
     vault files untouched), with all strings localized (`ru` and `en`).
8. **Public plugin API (`@amby/plugin-api`) — done.**
   - Added workspace package `packages/plugin-api` (`@amby/plugin-api@1.0.0`, `PLUGIN_API_VERSION = 1`,
     entries `@amby/plugin-api` and `@amby/plugin-api/testing`, documented in `packages/plugin-api/README.md`,
     typechecked standalone in `npm run typecheck`) with narrow facades for storage, UI kit,
     notices/operation errors, scoped i18n (`useT`/`getT`/`createPluginI18n` + `api.i18n.addResources`),
     workspace chrome/stores/contexts, host events, shared ProseMirror runtime, utilities, and
     `ExtensionApi` contribution contracts.
   - Wired host runtime (`src/lib/modules/host/plugin-api-runtime.ts`, `plugin-api-testing.ts`) into
     `shared-modules.ts` under the single non-React specifier `@amby/plugin-api` (keeping only
     `react`, `react-dom`, `react/jsx-runtime`, and `@amby/plugin-api` external; third-party npm
     packages like `lucide-react`, `zustand`, and `motion/react` are bundled into `index.js`), with
     Vite/Vitest/TS aliases for dev and tests and async dev loading (`loadDevCreativeModuleDefinition`)
     to break host↔plugin import cycles.
   - Moved all Workshop UI translations out of `src/locales/resources.ts` into the plugin's own
     bundle (`src/components/workspace/creative/locales/resources.ts`, `ru` and `en`), registered
     via `api.i18n.addResources` on activation and removed on deactivation, with structure and
     unused-key tests; host-side strings (store entries, plugin-required fallback, activity bar
     settings label, and `creative.errors` used by `src/lib/project-errors.ts`) remain in `resources.ts`.
   - Moved Workshop-only helpers (`manuscript-compiler.ts`, `fractional-index.ts`) into `creative/`
     (keeping `ARC_COLORS` in `src/themes/palettes.ts` and exposed through `@amby/plugin-api`),
     migrated all Workshop runtime and test files onto `@amby/plugin-api` and
     `@amby/plugin-api/testing`, and added both an AST Vitest guard (`creative-isolation-guard.test.ts`)
     and an ESLint `no-restricted-imports` rule forbidding `@/…` or escaping relative imports in
     `creative/**` while preserving the reverse guard.
   - Relaxed the Workshop package manifest and catalog pin to `apiVersion: 1`, `minAppVersion` =
     current app version, open `maxAppVersion`, and `versions.json` recording the current version.
9. **Workshop moves to `AmbyNotes-CreativeWorkshop` — done.**
   - Exported `src/components/workspace/creative/**` with its full 88-commit history (`git subtree split`) into `MrDarkOm/AmbyNotes-CreativeWorkshop` (`src/` layout, `LICENSE` AGPL-3.0, `README.md`, `AGENTS.md`).
   - Host dependency model (owner decision): the plugin repo pins `MrDarkOm/amby-notes` in `amby-host.json` (overridden locally via `AMBY_HOST_DIR`, default `../amby-notes`) so `@amby/plugin-api`, `@amby/plugin-api/testing`, tooling, and `node_modules` come from the host checkout without npm publication.
   - Added standalone `package.json`, `manifest.json` (`version: "0.1.10"`, `minAppVersion: "0.1.10"`, `apiVersion: 1`, strict SemVer independent of app releases from now on), `versions.json`, `tsconfig.json`, `vitest.config.ts`, `eslint.config.mjs`, `scripts/build-package.mjs` (signed via host `scripts/module-signing-key.mjs`, plus `--unsigned`, `--verify`, and `--check-tag`), isolation and package-build tests, and GitHub Actions workflows (`.github/workflows/ci.yml` and `.github/workflows/release.yml` refusing unsigned releases).
   - Removed `src/components/workspace/creative/**`, `scripts/build-creative-package.mjs`, `scripts/build-plugins.mjs`, `build:plugins`, `dist-plugins`, and the app release workflow's Workshop packaging job/guard from `amby-notes`; preserved Rust backend contract fixtures in `tests/fixtures/` (`real-workshop.fixture.json`, `interface-label-keys.json`).
   - Updated dev mode (`dev-creative-source.ts` + `vite.config.ts`) to resolve `virtual:amby-dev-creative` from `AMBY_CREATIVE_DIR` (default `../AmbyNotes-CreativeWorkshop`) when present and return `null` when absent (packaged builds remain download-only).
   - Updated isolation guards (`creative-isolation-guard.test.ts` + ESLint) to assert the app contains zero Workshop source code, adapted host unit/e2e tests (`tests/e2e/plugins.spec.ts`) to run cleanly without a local plugin checkout, and updated maps and docs.
10. **Community plugins ("Add your own plugin") + plugin styles — done.**
    - **Plugin styles (official + community):** optional `styles.css` is checksummed in all package formats and signed via `canonicalManifestBytes` (`style` field) for official packages; `ModuleHost` injects `<style data-amby-module-style="<id>">` on activation and removes it on deactivation/disposal/uninstall. Dev mode (`dev-creative-source.ts` + `vite.config.ts`) mirrors the same lifecycle via `virtual:amby-dev-creative-style`. The Workshop package and dev path compile its Tailwind utilities with the [plugin API preset](../../packages/plugin-api/README.md#3-plugin-styles-stylescss), with Preflight disabled and generated rules in a per-plugin cascade layer. Community packages provide their finished stylesheet.
    - **Workshop CSS extraction:** moved all Workshop-only CSS rules (`.amby-creative-gallery-*`, `.amby-desk-packed`, `.ProseMirror .amby-entity-name`, and `[data-dossier-frame]`/`[data-dossier-sections]` rules) out of `src/themes/app.css` into `src/styles.css` in `AmbyNotes-CreativeWorkshop`; the plugin keeps version `0.1.10` while it is still being finished, and its release tag is moved instead of bumped.
    - **Obsidian trust model & global switch:** community plugins are unsigned and run in the main renderer on `@amby/plugin-api` after an explicit warning confirmation (`confirmations.installCommunityPlugin`), gated by a global **Third-party plugins** switch (`prefs.thirdPartyPluginsEnabled`, default off, enforced in both Rust `read_community_module` and TS `evaluateCommunityPluginExecution` / `ModuleHost`). Turning the switch off immediately deactivates and disposes all community plugins (removing their styles and contributions) without uninstalling them; installing the first community plugin prompts to turn it on. **2026-12-10 (owner):** the switch is no longer shown in Settings. It is a one-time consent ("Allow third-party plugins?") asked when a third-party plugin is installed or first switched on. The visible control is **Safe mode** (`prefs.pluginSafeMode`, default off), which stops every plugin — official and third-party — without uninstalling it (`ModuleHost.reconcileWorkspace`). CSP remains unchanged (`connect-src 'self'`).
    - **Rust install & load boundary (`src-tauri/src/plugin_zip.rs`, `package_manager.rs`, `commands/modules.rs`):** strict bounded ZIP reader (size/uncompressed zip-bomb/entry-count caps, CRC-32, UTF-8, no traversal/symlinks/extra files; `manifest.json` + `main.js` + optional `styles.css` at root or single top folder), GitHub release asset allow-list (`https://github.com/<owner>/<repo>/releases/download/<version>/{manifest.json,main.js,styles.css}`), `.amby-pkg` support (signature optional for community; validly officially signed allow-listed packages treated as official), IPC-03 file-picker grants (`pick_plugin_package_file`), manifest validation (`apiVersion: 1` required — missing `apiVersion` refused with `NOT_FOR_AMBY`; built-in IDs and `amby.` prefix refused with `RESERVED_ID`), local SHA-256 checksums, atomic publish recording `trust` and `source` (`zip` / `amby-pkg` / `github:owner/name`), and `read_community_module` refusing when the global switch is off.
    - **Settings UI & developer docs:** **Add your own plugin** button next to **Plugin Store** (ZIP/package picker + GitHub link tab with Stage-7 version selection reuse), **Third-party** badge, global **Third-party plugins** switch, GitHub **Update** flow, and **Remove** flow preserving vault files; documented community plugin authoring & CSS scoping in `packages/plugin-api/README.md` with a minimal working example under `packages/plugin-api/example/`.

## Plugin contribution API (`ExtensionApi`)

The next capabilities (commands and hotkeys, speech, own tabs, network, formats) are designed in
[plugin-api.md](plugin-api.md).

Plugins integrate with the host exclusively through registries in `src/lib/modules/host/registries.ts`
(exposed on `ExtensionApi` in `src/lib/modules/host/sdk.ts`, consumed via React hooks in
`src/lib/modules/host/use-contributions.ts`). `ModuleHost.deactivateModule` unregisters every
contribution and stops every background task automatically so the app behaves as if the plugin never
existed:

- **Tree decorations (`api.treeDecorations.register`)**: per-item icon/statusIcon/label/hidden/sortGroup/extraChildren/contextMenuItems,
  whole-tree projection (`decorateTree`), tree selection intercepts (`onSelectItem`), and temporary
  folder reveal targets (`getRevealTarget`/`clearRevealTarget`). Default without plugin: plain folders
  and notes.
- **Panel contributions (`api.panels`)**: dock panels (`register` with optional `legacyIds`,
  `isDockVisible`, `subscribeVisibility`), `registerFilesView` (deprecated: the file panel no longer
  shows contributed views or a header button for them; use a dock panel), global "New item" dialog sections (`registerCreateSection`),
  and empty-tab action sections (`registerEmptyTabSection`). Default without plugin: no extra buttons,
  views, or create sections.
- **Tab kinds & navigation (`api.tabKinds.register`)**: virtual or custom tab kinds with renderer
  (`TabRenderHost`), tab-bar icon (`getTabIcon`), tab history Back/Forward resolution
  (`resolveHistoryTarget`), and link resolution (`resolveLinkTarget`). Default without plugin: files
  open normally; saved plugin tabs render `ModuleRequiredFallback`.
- **Editor extensions & note-side decorations (`api.editorExtensions.register`)**: Tiptap extensions,
  dynamic ProseMirror plugin bridges (`TiptapPluginBridge`), CodeMirror extensions (reconfigured via
  `Compartment`), note-level React providers (`NoteProvider`), editor frames (`EditorFrame`), header
  breadcrumb trails (`NoteTrail`), and hidden database property filters (`getHiddenDatabasePropertyIds`).
  Default without plugin: plain text with no mention extension or dossier chrome.
- **Document editors (`api.documentEditors.register`)**: the lazily loaded editor of the canvas or
  sketch layer, accepted only from the module that owns the format. Both built-in board editors use
  it. The host keeps loading, autosave, recovery and conflicts. Default without the module:
  `ModuleRequiredFallback`.
- **Commands (`api.commands.registerCommand`)**: found in search and Settings → Shortcuts, with a
  shortcut people can change; `api.commands.register` adds dock buttons.
- **Settings (`api.settings`)**: the plugin's own object, per vault or per device.
- **Editor (`api.editor`)**: text at the cursor of the open note, in Live Preview and Source.
- **Own screens (`api.panels.registerPanel`, `api.tabs`, `api.menus`, `api.events`)**: panels with a
  dock button, tabs, items in the note and selection menus, and news of opened, saved and changed files.
- **Network and secrets (`api.network`, `api.secrets`)**: web requests made by Rust, keys in the
  system key store.
- **AI and dictation (`api.ai`, `api.dictation`)**: chat with the person's own models without
  exposing keys or endpoints, refused while the AI module is off; the system's dictation on macOS.
- **Commands, tasks & workspace events (`api.commands`, `api.tasks`, `api.workspaceEvents`)**: dock
  commands with generic `activatePanel`/`openTab`, managed background tasks stopped on deactivate,
  and vault path-move notifications (`onPathsMoved`).
- **Settings (`ModuleDefinition.settings`)**: optional settings component rendered reactively in
  Settings → Plugins.

Each stage: tests first, `updates/upd_next.md`, maps updated, native check for stages 3–4
(Tauri config/CSP/IPC changes).

## Risks

- Offline users cannot install the Workshop until they are online once.
- A release without the matching Workshop package breaks the Workshop for that version:
  the release workflow must refuse to publish an app without it.
- The signing key's private half lives only in the owner's Keychain; CI needs the secret
  `AMBY_MODULE_SIGNING_KEY` to sign packages (owner adds it by hand).
