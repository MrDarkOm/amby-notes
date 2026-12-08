# Modules and packages map

Owns feature lifecycle, capability checks, registries, profiles and package clients.
Feature UI lives under [workspace](../../components/workspace/MAP.md).

| Concern                                     | Owner                                                                                                                                                                                                                                                                                                                                                                              |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Public module API / types                   | [index.ts](index.ts), [types.ts](types.ts)                                                                                                                                                                                                                                                                                                                                         |
| Module activation / deactivation            | [host/module-host.ts](host/module-host.ts), [host/execution-policy.ts](host/execution-policy.ts), [host/plugin-download-notice.ts](host/plugin-download-notice.ts)                                                                                                                                                                                                                 |
| Shared-module bridge and plugin API         | [host/shared-modules.ts](host/shared-modules.ts), [host/plugin-api-runtime.ts](host/plugin-api-runtime.ts), [host/plugin-api-testing.ts](host/plugin-api-testing.ts), [packages/plugin-api](../../../packages/plugin-api/README.md)                                                                                                                                                |
| Registries / SDK / capabilities / hooks     | [host/registries.ts](host/registries.ts), [host/sdk.ts](host/sdk.ts), [host/use-contributions.ts](host/use-contributions.ts), [host/capability-broker.ts](host/capability-broker.ts)                                                                                                                                                                                               |
| Built-in feature definitions                | [host/builtins.ts](host/builtins.ts), workspace feature `*-module.tsx` files                                                                                                                                                                                                                                                                                                       |
| Safe mode                                   | [host/safe-mode.ts](host/safe-mode.ts)                                                                                                                                                                                                                                                                                                                                             |
| Workspace profiles and module configuration | [profiles.ts](profiles.ts), [workspace-modules.ts](workspace-modules.ts), [global-registry.ts](global-registry.ts), [plugin-state.ts](plugin-state.ts)                                                                                                                                                                                                                             |
| Package discovery / validation / install    | [package-manager/](package-manager/) (`registry.ts`, `catalog.ts`, `catalog-install.ts`, `community-install.ts`, `controls.ts`, `validator.ts`, `installer.ts`, `install-errors.ts`)                                                                                                                                                                                               |
| Community runtime / sandbox / revocation    | [community/](community/)                                                                                                                                                                                                                                                                                                                                                           |
| Native package boundary and publication     | [commands/modules.rs](../../../src-tauri/src/commands/modules.rs), [package_manager.rs](../../../src-tauri/src/package_manager.rs), [plugin_zip.rs](../../../src-tauri/src/plugin_zip.rs)                                                                                                                                                                                          |
| Module and plugin settings                  | [settings-modules.tsx](../../components/workspace/settings/settings-modules.tsx), [settings-plugins.tsx](../../components/workspace/settings/settings-plugins.tsx), [settings-community-plugin-dialog.tsx](../../components/workspace/settings/settings-community-plugin-dialog.tsx), [use-module-install-flow.ts](../../components/workspace/settings/use-module-install-flow.ts) |

[Workspace feature definitions](../../components/workspace/modules.ts) separate built-in modules from opt-in plugins (`plugin: true`). Built-ins ship inside the app, are always installed, and cannot be staged or uninstalled (enforced in TS and Rust via `BUILTIN_MODULE_IDS`, plus retired `amby.sync`). Only plugins (`amby.creative`) appear in `OFFICIAL_PLUGIN_CATALOG` and the package pipeline. The global registry ignores legacy `uninstalled` entries for built-ins, migrates legacy `source: "builtin"` plugins to `needsDownload: true` in packaged builds (dev stays bundled), and tracks bundled installs/removals. Presets keep feature IDs, mark missing plugins "Needs download", and resolve against ready installed features at activation.

[Supernotes](../../components/workspace/supernotes-module.ts) controls the user-facing bundle
actions. With the module off, the workspace projects [bundle folders](../../components/workspace/tree/bundle-folders.ts) and opens existing layers from their file rows.
The [bundle format](../../../docs/bundle-system.md#workspace-module) is shared by the workspace,
filesystem operations and Creative Studio.

Presets: [use-presets.ts](../../components/workspace/use-presets.ts); each vault runs its own preset from Minimal/Standard/Writer ([profiles.ts](profiles.ts), [starter-presets.ts](../../components/workspace/starter-presets.ts)). Legacy vaults migrate on open via [preset-migration.ts](../../components/workspace/preset-migration.ts) (`.amby/migrations/preset-own-v1/` backup/outcome/rollback); starter flow in [welcome/](../../components/workspace/welcome/).

Profile snapshots are unsigned; readers ignore legacy signatures and [app-config.ts](../../components/workspace/app-config.ts) drops them on replace while preserving unknown keys.

[CLI catalog](../../../crates/amby-core/src/vault_tools/module-catalog.json) mirrors Settings modules (checked by [module-catalog.test.ts](module-catalog.test.ts)); [workspace-config-events.ts](../../components/workspace/workspace-config-events.ts) debounces native config reloads.

A disabled module must not retain active capabilities or duplicate core persistence.
Keep crash recovery available independently of optional history UI. Validate
packages at both boundaries; a valid version is not an execution permission.
Read the package-version contract in [engineering.md](../../../docs/engineering.md)
and current implementation before changing installation or activation semantics.
The official signing trust anchor (`OFFICIAL_ED25519_*` in `validator.ts` and `package_manager.rs`) is provisioned for `amby-official-2026-11`; tests sign with ephemeral keys from [package-manager/test-signing.ts](package-manager/test-signing.ts), guarded by [signing-trust.test.ts](package-manager/signing-trust.test.ts). Generic unguarded execution stays off (`INSTALLED_MODULE_EXECUTION_ENABLED = false`, `THIRD_PARTY_PACKAGES_ENABLED = false`).

Official allow-listed packages (`TRUSTED_OFFICIAL_RENDERER_MODULES`, currently `amby.creative`) load via `read_verified_official_module` + `evaluateTrustedOfficialPackageExecution` (Ed25519 signature over `canonicalManifestBytes` including `style`, SHA-256 checksums, `kind === "official"`, `PLUGIN_API_VERSION = 1`, app-version range). Community plugins follow the Obsidian trust model: Settings → Plugins → **Add your own plugin** accepts `.zip` (`manifest.json` + `main.js` + optional `styles.css`), GitHub `<owner>/<name>` / URL (`releases/download/<version>/{manifest.json,main.js,styles.css}`), or `.amby-pkg`, after explicit warning confirmation. Built-in IDs and `amby.` are refused (`RESERVED_ID`); missing `apiVersion` is refused (`NOT_FOR_AMBY`). Community packages publish atomically with `trust: "community"`, `source`, and local SHA-256 checksums; `read_community_module` + `evaluateCommunityPluginExecution` load them via revoked `blob:` URL and `SHARED_MODULES` only when `prefs.thirdPartyPluginsEnabled` (default off) is on in both Rust and TS. Switching it off deactivates and disposes all community plugins without uninstalling. Plugin `styles.css` (official + community) is injected as `<style data-amby-module-style="<id>">` on activation and removed on deactivation/removal.

Rust fetches `plugins.json` (runtime) and `community-plugins.json` (runtime) over HTTPS from allow-listed hosts. The fetchers keep app-data caches `plugin-registry-cache.json` (runtime) and `plugin-community-registry-cache.json` (runtime). Official entries fall back to the bundled catalog if metadata is incomplete. A missing community registry is empty. Community entries require `kind: "community"` and exclude reserved IDs and official duplicates. The **Community** tab uses `installCommunityPluginFromGithub` and the install confirmation.

[Packaged developer mode](host/development-plugins.ts) loads picker-approved folders and reloads them via the community host. [SDK build CLI](../../../packages/plugin-api/cli.mjs).

[dev-plugin-sources.ts](host/dev-plugin-sources.ts) lazy-loads checkouts by manifest ID from
`AMBY_DEV_PLUGINS`. The Creative Workshop lives in `MrDarkOm/AmbyNotes-CreativeWorkshop` (external plugin repository).
Development also finds the sibling checkout or `AMBY_CREATIVE_DIR`. Settings lists local
community checkouts for the dev run, with imports gated by the third-party switch.
Production and app Vitest use an empty source map. Dev and package builds combine custom CSS
with [layered Tailwind utilities](../../../packages/plugin-api/build-tailwind.mjs).
`SHARED_MODULES` exposes React specifiers and [the plugin API](../../../packages/plugin-api/). Plugins integrate via
`ExtensionApi` and unregister on deactivate. [The isolation guard](host/creative-isolation-guard.test.ts)
and ESLint enforce source isolation.

Tests: host lifecycle/capability/workspace tests, community tests, package-manager
tests, [modular-acceptance.test.ts](modular-acceptance.test.ts) and native package
tests in `package_manager.rs`. Shared version cases live in
[package-versions.json](../../../tests/fixtures/package-versions.json).
The modular documents under `docs/road/` are plans/audits, not an API reference.

Plugin namespace and host translations share [the interface locale](../i18n.ts).
For a locale other than Russian or English, a missing plugin translation falls back to English first.
