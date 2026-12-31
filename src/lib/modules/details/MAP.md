# Modules and packages: how it works

Where the files are: [the overview](../MAP.md).

[Workspace feature definitions](../../../components/workspace/modules.ts) separate built-in modules from opt-in plugins (`plugin: true`). Built-ins ship inside the app, are always installed, and cannot be staged or uninstalled (enforced in TS and Rust via `BUILTIN_MODULE_IDS`, plus retired `amby.sync`). Only plugins (`amby.creative`) appear in `OFFICIAL_PLUGIN_CATALOG` and the package pipeline. The global registry ignores legacy `uninstalled` entries for built-ins, migrates legacy `source: "builtin"` plugins to `needsDownload: true` in packaged builds (dev stays bundled), and tracks bundled installs/removals. Presets keep feature IDs, mark missing plugins "Needs download", and resolve against ready installed features at activation.

[Supernotes](../../../components/workspace/supernotes-module.ts) controls the user-facing bundle
actions. With the module off, the workspace projects [bundle folders](../../../components/workspace/tree/bundle-folders.ts) and opens existing layers from their file rows.
The [bundle format](../../../../docs/bundle-system.md#workspace-module) is shared by the workspace,
filesystem operations and Creative Studio.

Presets: [use-presets.ts](../../../components/workspace/use-presets.ts); each vault runs its own preset from Minimal/Standard/Writer ([profiles.ts](../profiles.ts), [starter-presets.ts](../../../components/workspace/starter-presets.ts)). Legacy vaults migrate on open via [preset-migration.ts](../../../components/workspace/preset-migration.ts) (`.amby/migrations/preset-own-v1/` backup/outcome/rollback); starter flow in [welcome/](../../../components/workspace/welcome/).

Profile snapshots are unsigned; readers ignore legacy signatures and [app-config.ts](../../../components/workspace/app-config.ts) drops them on replace while preserving unknown keys.

[CLI catalog](../../../../crates/amby-core/src/vault_tools/module-catalog.json) mirrors Settings modules (checked by [module-catalog.test.ts](../module-catalog.test.ts)); [workspace-config-events.ts](../../../components/workspace/workspace-config-events.ts) debounces native config reloads.

A disabled module must not keep capabilities or duplicate core persistence.
Keep crash recovery independent of optional history UI. Validate
packages at both boundaries; validity is not permission to run.
Read the package-version contract in [engineering.md](../../../../docs/engineering.md)
and the code before changing installation or activation.
The official signing trust anchor (`OFFICIAL_ED25519_*` in `validator.ts` and [package_manager/verification.rs](../../../../src-tauri/src/package_manager/verification.rs)) is provisioned for `amby-official-2026-11`; tests sign with ephemeral keys from [package-manager/test-signing.ts](../package-manager/test-signing.ts), guarded by [signing-trust.test.ts](../package-manager/signing-trust.test.ts). Generic unguarded execution stays off (`INSTALLED_MODULE_EXECUTION_ENABLED = false`, `THIRD_PARTY_PACKAGES_ENABLED = false`).

Official allow-listed packages (`TRUSTED_OFFICIAL_RENDERER_MODULES`, currently `amby.creative`) load via `read_verified_official_module` + `evaluateTrustedOfficialPackageExecution` (Ed25519 signature over `canonicalManifestBytes` including optional `style` and `tokens`, SHA-256 checksums, `kind === "official"`, `PLUGIN_API_VERSION = 1`, app-version range). Community plugins follow the Obsidian trust model: Settings → Plugins → **Add your own plugin** accepts `.zip` (`manifest.json` + `main.js` + optional `styles.css`), GitHub `<owner>/<name>` / URL (`releases/download/<version>/{manifest.json,main.js,styles.css}`), or `.amby-pkg`, after explicit warning confirmation. Built-in IDs and `amby.` are refused (`RESERVED_ID`); missing `apiVersion` is refused (`NOT_FOR_AMBY`). Community packages publish atomically with `trust: "community"`, `source`, and local SHA-256 checksums; `read_community_module` + `evaluateCommunityPluginExecution` load them via revoked `blob:` URL and `SHARED_MODULES` only when `prefs.thirdPartyPluginsEnabled` (default off) is on in both Rust and TS. Switching it off deactivates and disposes all community plugins without uninstalling. Plugin `styles.css` (official + community) is injected as `<style data-amby-module-style="<id>">` on activation and removed on deactivation/removal.

Rust fetches `plugins.json` (runtime) and `community-plugins.json` (runtime) over HTTPS from allow-listed hosts. The fetchers keep app-data caches `plugin-registry-cache.json` (runtime) and `plugin-community-registry-cache.json` (runtime). Official entries fall back to the bundled catalog if metadata is incomplete. A missing community registry is empty. Community entries require `kind: "community"` and exclude reserved IDs and official duplicates. Browse combines official and community entries. Community installs use `installCommunityPluginFromGithub` and the install confirmation.

[Plugin updates](../package-manager/plugin-updates.ts) share the verified package path across Browse,
plugin details and [startup](../package-manager/plugin-auto-updates.ts). Workspace preset hydration
schedules one idle check per desktop launch when `prefs.pluginAutoUpdate` is enabled. Safe mode
and development sources are excluded, and community updates require the third-party consent (`thirdPartyPluginsEnabled`). Safe mode (`prefs.pluginSafeMode`, mirrored by `use-presets` into `ModuleHost.setSafeMode`) stops every plugin and skips automatic updates. An active
plugin can implement `prepareDeactivate` to account for pending work before an automatic update.
The background install leaves a running instance loaded so work started during the download
is preserved. A fresh launch loads the published version.

[Packaged developer mode](../host/development-plugins.ts) loads picker-approved folders and reloads them via the community host. [SDK build CLI](../../../../packages/plugin-api/cli.mjs).

[dev-plugin-sources.ts](../host/dev-plugin-sources.ts) lazy-loads checkouts by manifest ID from
`AMBY_DEV_PLUGINS`. The official plugins live in `MrDarkOm/AmbyNotes-CreativeWorkshop` (external plugin repository)
and `MrDarkOm/AmbyNotes-Excalidraw` (external plugin repository).
Development also finds these sibling checkouts or `AMBY_CREATIVE_DIR`. Settings lists local
community checkouts for the dev run, with imports gated by the third-party switch.
Production and app Vitest use an empty source map. Dev and package builds combine custom CSS
with [layered Tailwind utilities](../../../../packages/plugin-api/build-tailwind.mjs).
`SHARED_MODULES` exposes React specifiers and [the plugin API](../../../../packages/plugin-api/). Plugins integrate via
`ExtensionApi` and unregister on deactivate. [The isolation guard](../host/creative-isolation-guard.test.ts)
and ESLint enforce source isolation.

Tests: host lifecycle/capability/workspace tests, community tests, package-manager
tests, [modular-acceptance.test.ts](../modular-acceptance.test.ts) and native package
tests in [package_manager/tests.rs](../../../../src-tauri/src/package_manager/tests.rs). Shared version cases live in
[package-versions.json](../../../../tests/fixtures/package-versions.json).
`docs/road/` holds plans, not an API reference.

Plugin namespace and host translations share [the interface locale](../../i18n.ts).
For a locale other than Russian or English, a missing plugin translation falls back to English first.

`ModuleHost` takes token declarations from verified package manifests or local checkout manifests
and injects light/dark defaults only for active plugins. React contribution surfaces use
[PluginRoot](../host/plugin-root.tsx), with a shared body portal per plugin for floating UI.
[tokens and styles in the plugin API guide](../../../../packages/plugin-api/README.md#3-plugin-styles-stylescss)
describe names, the cascade layer, and when embedded host markup needs separate styling.
