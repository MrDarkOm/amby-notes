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

1. **Plugins section and store UI.** Separate plugin registry; Workshop moves from
   `MODULE_REGISTRY` to it; Plugins section with list, switches, settings pane, remove action;
   store dialog with install; installed/enabled state stored globally, presets include
   plugins. Code is still bundled at this stage, gated by the installed state.
2. **Shared-module bridge and package build.** Host registry of shared modules; Vite build
   of `amby.creative` as a package (entry, style, manifest, checksums); signing with the
   owner's Keychain key; release asset upload in the release workflow.
3. **Trusted official loader.** Download, verify, publish (existing Rust), blob import,
   activation through the module host, failure → quarantine with a notice, safe mode skips
   plugins.
4. **Migration and removal from the bundle.** Users who had the Workshop on see it in Plugins
   as "needs download" with one-click install; Workshop files show the "module required"
   screen with an install button; the Workshop leaves the main bundle.

Each stage: tests first, `updates/upd_next.md`, maps updated, native check for stages 3–4
(Tauri config/CSP/IPC changes).

## Risks

- Offline users cannot install the Workshop until they are online once.
- A release without the matching Workshop package breaks the Workshop for that version:
  the release workflow must refuse to publish an app without it.
- The signing key's private half lives only in the owner's Keychain; CI needs the secret
  `AMBY_MODULE_SIGNING_KEY` to sign packages (owner adds it by hand).
