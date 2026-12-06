# Plugins section and plugin store: plan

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

## Plugin contribution API (`ExtensionApi`)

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
  `isDockVisible`, `subscribeVisibility`), files-panel header buttons and alternate views
  (`registerFilesView` with search sync), global "New item" dialog sections (`registerCreateSection`),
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
