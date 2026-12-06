# Modules and packages map

Owns feature lifecycle, capability checks, registries, profiles and package clients.
Feature UI lives under [workspace](../../components/workspace/MAP.md).

| Concern                                      | Owner                                                                                                                                                                                                                                                                                                                              |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Public module API / types                    | [index.ts](index.ts), [types.ts](types.ts)                                                                                                                                                                                                                                                                                         |
| Module activation / deactivation             | [host/module-host.ts](host/module-host.ts)                                                                                                                                                                                                                                                                                         |
| Registries / SDK / capabilities              | [host/registries.ts](host/registries.ts), [host/sdk.ts](host/sdk.ts), [host/capability-broker.ts](host/capability-broker.ts)                                                                                                                                                                                                       |
| Built-in feature definitions                 | [host/builtins.ts](host/builtins.ts), workspace feature `*-module.tsx` files                                                                                                                                                                                                                                                       |
| Safe mode                                    | [host/safe-mode.ts](host/safe-mode.ts)                                                                                                                                                                                                                                                                                             |
| Workspace profiles and module configuration  | [profiles.ts](profiles.ts), [workspace-modules.ts](workspace-modules.ts), [global-registry.ts](global-registry.ts)                                                                                                                                                                                                                 |
| Package discovery / validation / install     | [package-manager/catalog.ts](package-manager/catalog.ts), [package-manager/validator.ts](package-manager/validator.ts), [package-manager/installer.ts](package-manager/installer.ts), [package-manager/install-errors.ts](package-manager/install-errors.ts) (code → text of a failed install/rollback/removal)                    |
| Community runtime / sandbox / revocation     | [community/](community/)                                                                                                                                                                                                                                                                                                           |
| Native package boundary and disk publication | [commands/modules.rs](../../../src-tauri/src/commands/modules.rs), [package_manager.rs](../../../src-tauri/src/package_manager.rs)                                                                                                                                                                                                 |
| User settings                                | [settings-modules.tsx](../../components/workspace/settings/settings-modules.tsx), [use-module-install-flow.ts](../../components/workspace/settings/use-module-install-flow.ts) (the download dialogs, progress and failure text), [settings-package-manager.tsx](../../components/workspace/settings/settings-package-manager.tsx) |

[Supernotes](../../components/workspace/supernotes-module.ts) controls the user-facing bundle
actions. With the module off, the workspace projects [bundle folders](../../components/workspace/tree/bundle-folders.ts) and opens existing layers from their file rows.
The [bundle format](../../../docs/bundle-system.md#workspace-module) is shared by the workspace,
filesystem operations and Creative Studio.

Presets: [use-presets.ts](../../components/workspace/use-presets.ts); a vault always runs a preset of
its own, made from a starting set (Minimal / Standard / Writer) defined in [profiles.ts](profiles.ts)
and wrapped by [starter-presets.ts](../../components/workspace/starter-presets.ts). Existing vaults on
a built-in preset migrate on open through [preset-migration.ts](../../components/workspace/preset-migration.ts)
with `.amby/migrations/preset-own-v1/` backup, outcome record and rollback. The first-launch wizard
and new-vault starter flow live in [welcome/](../../components/workspace/welcome/).

Profile snapshots are unsigned. The module config readers ignore legacy snapshot signatures.
[app-config.ts](../../components/workspace/app-config.ts) drops the legacy field when replacing
a snapshot and preserves unknown snapshot keys. Reads and unrelated writes leave it on disk.

The [CLI catalog](../../../crates/amby-core/src/vault_tools/module-catalog.json) lists the Settings
modules and their dependencies. [module-catalog.test.ts](module-catalog.test.ts) checks their IDs,
labels and descriptions against Settings. [workspace-config-events.ts](../../components/workspace/workspace-config-events.ts)
debounces native workspace config reloads for presets and Settings.

A disabled module must not retain active capabilities or duplicate core persistence.
Keep crash recovery available independently of optional history UI. Validate
packages at both boundaries; a valid version is not an execution permission.
Read the package-version contract in [engineering.md](../../../docs/engineering.md)
and current implementation before changing installation or activation semantics.
The official signing trust anchor (`OFFICIAL_ED25519_*` in `validator.ts` and `package_manager.rs`) is a
placeholder until the owner creates the key (MOD-01); tests sign only with ephemeral keys from
[package-manager/test-signing.ts](package-manager/test-signing.ts), and [signing-trust.test.ts](package-manager/signing-trust.test.ts) guards the trust anchors.

Tests: host lifecycle/capability/workspace tests, community tests, package-manager
tests, [modular-acceptance.test.ts](modular-acceptance.test.ts) and native package
tests in `package_manager.rs`. Shared version cases live in
[package-versions.json](../../../tests/fixtures/package-versions.json).
The modular documents under `docs/road/` are plans/audits, not an API reference.
