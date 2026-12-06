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
| Module settings                              | [settings-modules.tsx](../../components/workspace/settings/settings-modules.tsx), [use-module-install-flow.ts](../../components/workspace/settings/use-module-install-flow.ts) (the download dialogs, progress and failure text), [settings-package-manager.tsx](../../components/workspace/settings/settings-package-manager.tsx) |

[Workspace feature definitions](../../components/workspace/modules.ts) mark opt-in
plugins. The global registry restores built-in modules, keeps existing Workshop
installations and records bundled plugin installs and removals. Presets retain
their feature IDs and resolve them against installed features at activation.

[Supernotes](../../components/workspace/supernotes-module.ts) controls the user-facing bundle
actions. With the module off, the workspace projects [bundle folders](../../components/workspace/tree/bundle-folders.ts) and opens existing layers from their file rows.
The [bundle format](../../../docs/bundle-system.md#workspace-module) is shared by the workspace,
filesystem operations and Creative Studio.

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
