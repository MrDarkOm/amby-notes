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
     `scripts/build-modules.mjs` / `npm run build:modules`) bundles `creative-module.tsx` into a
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
4. **Migration and install prompts — done (bundle seam deferred by owner decision).**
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
   - **Deferred to a later stage (owner decision):** the ~19 static coordination/state helpers
     imported from `src/components/workspace/creative/` (`project-store`, `creative-nav-store`,
     `creative-placement-store`, `creative-settings-store`, `creative-history`,
     `project-tree-model`, `section-icons`, `use-project-controller`,
     `use-collection-folder-select`, `use-creative-tree-items`, `dossier/dossier-model`,
     `dossier/mention-model`) remain untouched for now and will be separated through contribution
     points later.
   - **Remaining release check:** owner native smoke check of downloading and loading the officially
     signed asset from a real release (requires the owner's Keychain signing key).

Each stage: tests first, `updates/upd_next.md`, maps updated, native check for stages 3–4
(Tauri config/CSP/IPC changes).

## Risks

- Offline users cannot install the Workshop until they are online once.
- A release without the matching Workshop package breaks the Workshop for that version:
  the release workflow must refuse to publish an app without it.
- The signing key's private half lives only in the owner's Keychain; CI needs the secret
  `AMBY_MODULE_SIGNING_KEY` to sign packages (owner adds it by hand).
